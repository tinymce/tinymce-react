
import { Assertions, Waiter } from '@ephox/agar';
import { afterEach, describe, it } from '@ephox/bedrock-client';
import { TinyAssertions, TinySelections } from '@ephox/mcagar';
import { PlatformDetection } from '@ephox/sand';
import { EditorEvent, Events, Editor as TinyMCEEditor } from 'tinymce';

import { getTinymce } from '../../../main/ts/TinyMCE';
import * as Loader from '../alien/Loader';
import { EventStore, VERSIONS } from '../alien/TestHelpers';

type SetContentEvent = EditorEvent<Events.EditorEventMap['SetContent']>;

describe('EditorBehaviourTest', () => {
  const browser = PlatformDetection.detect().browser;
  if (browser.isIE()) {
    // INT-2278: This test currently times out in IE so we are skipping it
    return;
  }
  const versionRegex = /6|7|8/;

  const isEditor = (val: unknown): val is TinyMCEEditor => {
    const tinymce = getTinymce(window);
    if (!tinymce) {
      return false;
    }
    return val instanceof tinymce.Editor;
  };

  const eventStore = EventStore();

  afterEach(() => {
    eventStore.clearState();
  });

  VERSIONS.forEach((version) =>
    Loader.withVersion(version, (render) => {
      it('Assert structure of tinymce and tinymce-react events', async () => {
        using ctx = await render({
          onEditorChange: eventStore.createHandler('onEditorChange'),
          onSetContent: eventStore.createHandler('onSetContent'),
        });

        // tinymce native event
        // initial content is empty as editor does not have a value or initialValue
        eventStore.each<SetContentEvent>('onSetContent', (events) => {
          // note that this difference in behavior in 5-6 may be a bug, the team is investigating
          Assertions.assertEq(
            'First arg should be event from Tiny',
            versionRegex.test(version) ? '<p><br data-mce-bogus="1"></p>' : '',
            events[0].editorEvent.content
          );
          Assertions.assertEq('Second arg should be editor', true, isEditor(events[0].editor));
        });
        eventStore.clearState();

        ctx.editor.setContent('<p>Initial Content</p>');
        // tinymce native event
        eventStore.each<SetContentEvent>('onSetContent', (events) => {
          Assertions.assertEq('onSetContent should have been fired once', 1, events.length);
          Assertions.assertEq(
            'First arg should be event from Tiny',
            '<p>Initial Content</p>',
            events[0].editorEvent.content
          );
          Assertions.assertEq('Second arg should be editor', true, isEditor(events[0].editor));
        });

        // tinymce-react unique event
        eventStore.each<string>('onEditorChange', (events) => {
          Assertions.assertEq('First arg should be new content', '<p>Initial Content</p>', events[0].editorEvent);
          Assertions.assertEq('Second arg should be editor', true, isEditor(events[0].editor));
        });
      });

      it('onEditorChange should only fire when the editors content changes', async () => {
        using ctx = await render({
          onEditorChange: eventStore.createHandler('onEditorChange'),
        });

        ctx.editor.setContent('<p>Initial Content</p>');
        ctx.editor.setContent('<p>Initial Content</p>'); // Repeat

        eventStore.each('onEditorChange', (events) => {
          Assertions.assertEq('onEditorChange should have been fired once', 1, events.length);
        });
      });

      it('Should be able to register an event handler after initial render', async () => {
        using ctx = await render({ initialValue: '<p>Initial Content</p>' });
        await ctx.reRender({ onSetContent: eventStore.createHandler('onSetContent') });

        TinyAssertions.assertContent(ctx.editor, '<p>Initial Content</p>');
        await Waiter.pWait(100); // Wait for React's state updates to complete before setting new content
        ctx.editor.setContent('<p>New Content</p>');

        eventStore.each<SetContentEvent>('onSetContent', (events) => {
          Assertions.assertEq(
            'Should have bound handler, hence new content',
            '<p>New Content</p>',
            events[0].editorEvent.content
          );
        });
      });

      it('Providing a new event handler and re-rendering should unbind old handler and bind new handler', async () => {
        using ctx = await render({ onSetContent: eventStore.createHandler('InitialHandler') });
        eventStore.each<SetContentEvent>('InitialHandler', (events) => {
          Assertions.assertEq(
            'Initial content is empty as editor does not have a value or initialValue',
            // note that this difference in behavior in 5-6 may be a bug, the team is investigating
            versionRegex.test(version) ? '<p><br data-mce-bogus="1"></p>' : '',
            events[0].editorEvent.content
          );
        });
        eventStore.clearState();
        ctx.editor.setContent('<p>Initial Content</p>');
        await ctx.reRender({ onSetContent: eventStore.createHandler('NewHandler') });
        await Waiter.pWait(100); // Wait for React's state updates to complete before setting new content
        ctx.editor.setContent('<p>New Content</p>');

        eventStore.each<SetContentEvent>('InitialHandler', (events) => {
          Assertions.assertEq(
            'Initial handler should have been unbound, hence initial content',
            '<p>Initial Content</p>',
            events[0].editorEvent.content
          );
        });
        eventStore.each<SetContentEvent>('NewHandler', (events) => {
          Assertions.assertEq(
            'New handler should have been bound, hence new content',
            '<p>New Content</p>',
            events[0].editorEvent.content
          );
        });
      });

      it('INT-3226: onEditorChange is triggered only once after calling insertContent', async () => {
        using ctx = await render({ onEditorChange: eventStore.createHandler('onEditorChange') });
        const { editor } = ctx;
        editor.setContent('<p>abc</p>');
        await Waiter.pTryUntilPredicate('Editor content is set to correct value', () => {
          return ctx.editor.getContent() === '<p>abc</p>';
        });
        eventStore.clearState();
        TinySelections.setSelection(editor, [ 0, 0 ], 1, [ 0, 0 ], 2);
        editor.insertContent('e');
        await Waiter.pTryUntilPredicate('Editor content is set to correct value', () => {
          return ctx.editor.getContent() === '<p>aec</p>';
        });
        eventStore.each<string>('onEditorChange', (events) => {
          Assertions.assertEq(
            'onEditorChange should have been triggered once',
            1,
            events.length
          );
        });
      });

      it('TINYINT-3466: onEditorChange should not fire for TinyMCE\'s init-time markup normalization on mount', async () => {
        let callCount = 0;
        // bare text gets wrapped in a <p> by TinyMCE's own normalization at init, with no user edit
        using ctx = await render({
          initialValue: 'Hello world',
          onEditorChange: () => {
            callCount++;
          }
        });

        await Waiter.pWait(100); // let any init-time async handling settle
        Assertions.assertEq('onEditorChange should not fire from init-time normalization', 0, callCount);

        TinySelections.setCursor(ctx.editor, [ 0, 0 ], 0);
        ctx.editor.insertContent('X');
        await Waiter.pTryUntilPredicate('Editor content reflects the edit', () =>
          ctx.editor.getContent().indexOf('X') > -1
        );
        Assertions.assertEq('onEditorChange should fire once for the real user edit', 1, callCount);
      });

      it('TINYINT-3466: onEditorChange should not fire when initialValue is set asynchronously', async () => {
        let callCount = 0;
        using ctx = await render({
          onEditorChange: () => {
            callCount++;
          }
        });
        await Waiter.pWait(100);
        callCount = 0; // ignore whatever happened on the initial empty mount

        // bare text gets wrapped in a <p> by TinyMCE's own normalization, with no user edit
        await ctx.reRender({
          onEditorChange: () => {
            callCount++;
          },
          initialValue: 'Hello world'
        });
        await Waiter.pWait(100);
        Assertions.assertEq('onEditorChange should not fire from async initialValue normalization', 0, callCount);

        TinySelections.setCursor(ctx.editor, [ 0, 0 ], 0);
        ctx.editor.insertContent('X');
        await Waiter.pTryUntilPredicate('Editor content reflects the edit', () =>
          ctx.editor.getContent().indexOf('X') > -1
        );
        Assertions.assertEq('onEditorChange should fire once for the real user edit', 1, callCount);
      });

      it('TINYINT-3466: onEditorChange should not fire when value is controlled for the first time asynchronously', async () => {
        let callCount = 0;
        using ctx = await render({
          onEditorChange: () => {
            callCount++;
          }
        });
        await Waiter.pWait(100);
        callCount = 0; // ignore whatever happened on the initial empty mount

        // bare text gets wrapped in a <p> by TinyMCE's own normalization, with no user edit.
        // Not awaited: setting `value` for the first time takes the no_events reset path, which
        // never fires the 'change' event that reRender's returned promise waits on.
        ctx.reRender({
          onEditorChange: () => {
            callCount++;
          },
          value: 'Hello world'
        }).catch(() => { /* reRender never resolves/rejects for this scenario, see comment above */ });
        await Waiter.pWait(100);
        Assertions.assertEq('onEditorChange should not fire from async value normalization', 0, callCount);

        TinySelections.setCursor(ctx.editor, [ 0, 0 ], 0);
        ctx.editor.insertContent('X');
        await Waiter.pTryUntilPredicate('Editor content reflects the edit', () =>
          ctx.editor.getContent().indexOf('X') > -1
        );
        Assertions.assertEq('onEditorChange should fire once for the real user edit', 1, callCount);
      });

      it('TINYINT-3466: onEditorChange should not fire for TinyMCE\'s init-time markup normalization on mount (inline)', async () => {
        let callCount = 0;
        // bare text gets wrapped in a <p> by TinyMCE's own normalization at init, with no user edit
        using ctx = await render({
          inline: true,
          initialValue: 'Hello world',
          onEditorChange: () => {
            callCount++;
          }
        });

        await Waiter.pWait(100); // let any init-time async handling settle
        Assertions.assertEq('onEditorChange should not fire from init-time normalization', 0, callCount);

        TinySelections.setCursor(ctx.editor, [ 0, 0 ], 0);
        ctx.editor.insertContent('X');
        await Waiter.pTryUntilPredicate('Editor content reflects the edit', () =>
          ctx.editor.getContent().indexOf('X') > -1
        );
        Assertions.assertEq('onEditorChange should fire once for the real user edit', 1, callCount);
      });

      it('TINYINT-3466: onEditorChange should not fire when initialValue is set asynchronously (inline)', async () => {
        let callCount = 0;
        using ctx = await render({
          inline: true,
          onEditorChange: () => {
            callCount++;
          }
        });
        await Waiter.pWait(100);
        callCount = 0; // ignore whatever happened on the initial empty mount

        // bare text gets wrapped in a <p> by TinyMCE's own normalization, with no user edit
        await ctx.reRender({
          inline: true,
          onEditorChange: () => {
            callCount++;
          },
          initialValue: 'Hello world'
        });
        await Waiter.pWait(100);
        Assertions.assertEq('onEditorChange should not fire from async initialValue normalization', 0, callCount);

        TinySelections.setCursor(ctx.editor, [ 0, 0 ], 0);
        ctx.editor.insertContent('X');
        await Waiter.pTryUntilPredicate('Editor content reflects the edit', () =>
          ctx.editor.getContent().indexOf('X') > -1
        );
        Assertions.assertEq('onEditorChange should fire once for the real user edit', 1, callCount);
      });

      it('TINYINT-3466: onEditorChange should not fire when value is controlled for the first time asynchronously (inline)', async () => {
        let callCount = 0;
        using ctx = await render({
          inline: true,
          onEditorChange: () => {
            callCount++;
          }
        });
        await Waiter.pWait(100);
        callCount = 0; // ignore whatever happened on the initial empty mount

        // bare text gets wrapped in a <p> by TinyMCE's own normalization, with no user edit.
        // Not awaited: setting `value` for the first time takes the no_events reset path, which
        // never fires the 'change' event that reRender's returned promise waits on.
        ctx.reRender({
          inline: true,
          onEditorChange: () => {
            callCount++;
          },
          value: 'Hello world'
        }).catch(() => { /* reRender never resolves/rejects for this scenario, see comment above */ });
        await Waiter.pWait(100);
        Assertions.assertEq('onEditorChange should not fire from async value normalization', 0, callCount);

        TinySelections.setCursor(ctx.editor, [ 0, 0 ], 0);
        ctx.editor.insertContent('X');
        await Waiter.pTryUntilPredicate('Editor content reflects the edit', () =>
          ctx.editor.getContent().indexOf('X') > -1
        );
        Assertions.assertEq('onEditorChange should fire once for the real user edit', 1, callCount);
      });
    })
  );
});
