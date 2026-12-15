/* eslint-disable @typescript-eslint/no-unused-vars */
import { Assertions } from '@ephox/agar';
import { beforeEach, describe, it } from '@ephox/bedrock-client';
import { Arr, Fun, Global, Strings } from '@ephox/katamari';
import { Attribute, Remove, SelectorFilter, SugarElement } from '@ephox/sugar';
import { ScriptLoader } from 'src/main/ts/ScriptLoader2';

import { render } from '../alien/Loader';
import { CLOUD_VERSIONS, VALID_API_KEY, VERSIONS, type Version } from '../alien/TestHelpers';

const assertTinymceVersion = (version: Version) => {
  Assertions.assertEq(`Loaded version of TinyMCE should be ${version}`, version, Global.tinymce.majorVersion);
};

// The TinyMCE 8 licensekeymanager plugin eagerly loads `licensekeymanager/js/commerciallicensekeymanager.min.js`, which
// references the global `tinymce` when it executes. Removing the script element doesn't stop it from running, so wait for
// any still in flight before deleting the global. TinyMCE's ScriptLoader removes the element once it loads or fails.
const waitForLicenseKeyManagerScripts = (): Promise<void> =>
  Promise.all(
    Array.from(document.querySelectorAll<HTMLScriptElement>('script[src*="licensekeymanager/js/"]'), (script) =>
      new Promise<void>((resolve) => {
        script.addEventListener('load', () => resolve(), { once: true });
        script.addEventListener('error', () => resolve(), { once: true });
      })
    )
  ).then(Fun.noop);

export const deleteTinymce = async (): Promise<void> => {
  await waitForLicenseKeyManagerScripts();
  ScriptLoader.reinitialize();

  delete Global.tinymce;
  delete Global.tinyMCE;
  const hasTinymceUri = (attrName: string) => (elm: SugarElement<Element>) =>
    Attribute.getOpt(elm, attrName).exists((src) => Strings.contains(src, 'tinymce'));

  const elements = Arr.flatten([
    Arr.filter(SelectorFilter.all('script'), hasTinymceUri('src')),
    Arr.filter(SelectorFilter.all('link'), hasTinymceUri('href')),
  ]);

  Arr.each(elements, Remove.remove);
};

describe('LoadTinyTest', () => {
  beforeEach(async () => {
    await deleteTinymce();
  });

  VERSIONS.forEach((version) => {
    it(`Should be able to load local version (${version}) of TinyMCE using the tinymceScriptSrc prop`, async () => {
      using _ = await render({ tinymceScriptSrc: `/project/node_modules/tinymce-${version}/tinymce.min.js`, licenseKey: 'gpl' });
      assertTinymceVersion(version);
    });
  });

  CLOUD_VERSIONS.forEach((version) => {
    it(`Should be able to load TinyMCE from Cloud (${version})`, async () => {
      const apiKey = VALID_API_KEY;
      using _ = await render({ apiKey, cloudChannel: version });
      assertTinymceVersion(version);
      Assertions.assertEq(
        'TinyMCE should have been loaded from Cloud',
        `https://cdn.tiny.cloud/1/${apiKey}/tinymce/${version}`,
        Global.tinymce.baseURI.source
      );
    });

    it(`Should be able to load TinyMCE (${version}) in hybrid`, async () => {
      using _ = await render({
        tinymceScriptSrc: [
          `/project/node_modules/tinymce-${version}/tinymce.min.js`
        ],
        apiKey: VALID_API_KEY,
        licenseKey: 'gpl',
        plugins: [ 'formatpainter' ],
        // TinyMCE 8 requires the Commercial License Key Manager to validate an apiKey. It's not
        // served from Tiny Cloud, so for a self-hosted core it needs to load from the local
        // `tinymce-premium` package instead. See https://www.tiny.cloud/docs/tinymce/latest/license-key/
        init: version === '8' ? {
          external_plugins: {
            licensekeymanager: '/project/node_modules/tinymce-premium/plugins/licensekeymanager/plugin.min.js',
            formatpainter: `https://cdn.tiny.cloud/1/${VALID_API_KEY}/tinymce-plugins/formatpainter/${version}/plugin.min.js`
          }
        } : {
          external_plugins: {
            formatpainter: `https://cdn.tiny.cloud/1/${VALID_API_KEY}/tinymce-plugins/formatpainter/${version}/plugin.min.js`,
          }
        },
      });
      assertTinymceVersion(version);
      Assertions.assertEq(
        'TinyMCE should have been loaded locally',
        `/project/node_modules/tinymce-${version}`,
        Global.tinymce.baseURI.path
      );
      Assertions.assertEq(
        'The formatpainter plugin should have been loaded from Cloud',
        `https://cdn.tiny.cloud/1/${VALID_API_KEY}/tinymce-plugins/formatpainter/${version}`,
        Global.tinymce.PluginManager.urls.formatpainter
      );
    });
  });
});
