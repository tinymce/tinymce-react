import { after, before, context } from '@ephox/bedrock-client';
import { Fun, Optional } from '@ephox/katamari';
import { Remove, SugarElement, SugarNode } from '@ephox/sugar';
import { VersionLoader } from '@tinymce/miniature';
import * as React from 'react';
import * as ReactDOMClient from 'react-dom/client';
import { setMode } from 'src/main/ts/Utils';
import { Editor as TinyMCEEditor } from 'tinymce';

import { Editor, IAllProps, IProps, Version } from '../../../main/ts/components/Editor';

// @ts-expect-error Remove when dispose polyfill is not needed
Symbol.dispose ??= Symbol('Symbol.dispose');
// @ts-expect-error Remove when dispose polyfill is not needed
Symbol.asyncDispose ??= Symbol('Symbol.asyncDispose');

export interface Context {
  DOMNode: HTMLElement;
  editor: TinyMCEEditor;
  ref: React.RefObject<Editor>;
}

const getRoot = () => Optional.from(document.getElementById('root')).getOrThunk(() => {
  const root = document.createElement('div');
  root.id = 'root';
  document.body.appendChild(root);
  return root;
});
// The TinyMCE 8 licensekeymanager plugin eagerly loads `licensekeymanager/js/commerciallicensekeymanager.min.js`, which
// references the global `tinymce` when it executes. Validating a 'gpl' key doesn't wait for that script, so a test can
// finish and remove the global before it runs. TinyMCE's ScriptLoader removes the script element once it loads or fails,
// so wait for any that are still in the DOM.
const waitForLicenseKeyManagerScripts = (): Promise<void> =>
  Promise.all(
    Array.from(document.querySelectorAll<HTMLScriptElement>('script[src*="licensekeymanager/js/"]'), (script) =>
      new Promise<void>((resolve) => {
        script.addEventListener('load', () => resolve(), { once: true });
        script.addEventListener('error', () => resolve(), { once: true });
      })
    )
  ).then(Fun.noop);

export interface ReactEditorContext extends Context, Disposable {
  reRender(props: IAllProps): Promise<void>;
  remove(): void;
}

export const render = async (props: Partial<IAllProps> = {}, container: HTMLElement = getRoot()): Promise<ReactEditorContext> => {
  const originalInit = props.init || {};
  const originalSetup = originalInit.setup || Fun.noop;
  const ref = React.createRef<Editor>();
  const root = ReactDOMClient.createRoot(container);

  const ctx = await new Promise<Context>((resolve, reject) => {
    const init: IProps['init'] = {
      ...originalInit,
      setup: (editor) => {
        originalSetup(editor);

        editor.on('SkinLoaded', () => {
          setTimeout(() => {
            Optional.from(ref.current)
              .bind((editorInstance) => Optional.from(editorInstance.editor?.targetElm))
              .map(SugarElement.fromDom)
              .filter(SugarNode.isHTMLElement)
              .map((val) => val.dom)
              .fold(() => reject('Could not find DOMNode'), (DOMNode) => {
                // This is a workaround to avoid a race condition occurring in tinymce 8 where licenseKeyManager is still validating the license key
                // after global tinymce is removed in a clean up. Specifically, it happens when unloading/loading different versions of TinyMCE
                if (editor.licenseKeyManager) {
                  editor.licenseKeyManager.validate({}).then(waitForLicenseKeyManagerScripts).then(() => {
                    resolve({
                      ref: ref as React.RefObject<Editor>,
                      editor,
                      DOMNode,
                    });
                  // eslint-disable-next-line no-console
                  }).catch((reason) => console.warn(reason));
                } else {
                  resolve({
                    ref: ref as React.RefObject<Editor>,
                    editor,
                    DOMNode,
                  });
                }
              });
          }, 0);
        });
      }
    };

    /**
     * NOTE: TinyMCE will manipulate the DOM directly and this may cause issues with React's virtual DOM getting
     * out of sync. The official fix for this is wrap everything (textarea + editor) in an element. As far as React
     * is concerned, the wrapper always only has a single child, thus ensuring that React doesn’t have a reason to
     * touch the nodes created by TinyMCE. Since this only seems to be an issue when rendering TinyMCE 4 directly
     * into a root and a fix would be a breaking change, let's just wrap the editor in a <div> here for now.
     */
    root.render(<div><Editor ref={ref} apiKey='no-api-key' {...props} init={init} licenseKey='gpl'/></div>);
  });

  const remove = () => {
    root.unmount();
    Remove.remove(SugarElement.fromDom(container));
  };

  return {
    ...ctx,
    /** By rendering the Editor into the same root, React will perform a diff and update. */
    reRender: (newProps: IAllProps) => new Promise<void>((resolve) => {
      root.render(<div><Editor apiKey='no-api-key' ref={ctx.ref} {...newProps}/></div>);

      if (newProps.disabled) {
        setMode(ctx.editor, 'readonly');
      }

      newProps.value
        ? ctx.editor.once('change', (_event) => resolve())
        : resolve();
    }),
    remove,
    [Symbol.dispose]: remove
  };
};

type RenderWithVersion = (
  props: Omit<IAllProps, 'cloudChannel' | 'tinymceScriptSrc'>,
  container?: HTMLElement | HTMLDivElement
) => Promise<ReactEditorContext>;

export const withVersion = (version: Version, fn: (render: RenderWithVersion) => void): void => {
  context(`TinyMCE (${version})`, () => {
    before(async () => {
      await VersionLoader.pLoadVersion(version);
    });

    fn(render as RenderWithVersion);

    after(() => {
      // remove script tag for version
      const scriptTag = document.querySelector(`script[src*="tinymce-${version}"]`);
      if (scriptTag) {
        scriptTag.remove();
      }
    });
  });
};
