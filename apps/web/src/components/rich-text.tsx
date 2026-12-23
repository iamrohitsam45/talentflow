import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { cn } from '@talentflow/ui';
import { Bold, Heading2, Italic, Link2, List, ListOrdered, Quote, Redo2, Undo2 } from 'lucide-react';
import { useEffect } from 'react';

export default function RichTextEditor({
  value,
  onChange,
  label,
  invalid,
}: {
  value: string;
  onChange: (html: string) => void;
  label: string;
  invalid?: boolean;
}) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        link: { openOnClick: false, protocols: ['https', 'http', 'mailto'] },
        codeBlock: false,
        horizontalRule: false,
      }),
    ],
    content: value,
    editorProps: {
      attributes: {
        class: 'prose-job min-h-48 max-w-none px-3 py-3 outline-none',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
      },
    },
    onUpdate: ({ editor: e }) => onChange(e.isEmpty ? '' : e.getHTML()),
  });
  useEffect(() => {
    if (editor && !editor.isDestroyed && value !== editor.getHTML() && !editor.isFocused)
      editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e?.isActive('bold'),
      italic: e?.isActive('italic'),
      h: e?.isActive('heading', { level: 2 }),
      ul: e?.isActive('bulletList'),
      ol: e?.isActive('orderedList'),
      quote: e?.isActive('blockquote'),
      link: e?.isActive('link'),
    }),
  });
  if (!editor) return null;
  const chain = () => editor.chain().focus();
  const link = () => {
    if (active?.link) return void chain().unsetLink().run();
    const href = window.prompt('Link address');
    if (href && /^(https?:\/\/|mailto:)/i.test(href)) chain().extendMarkRange('link').setLink({ href }).run();
  };
  const tools: [string, typeof Bold, () => void, boolean | undefined][] = [
    ['Bold', Bold, () => chain().toggleBold().run(), active?.bold],
    ['Italic', Italic, () => chain().toggleItalic().run(), active?.italic],
    ['Heading', Heading2, () => chain().toggleHeading({ level: 2 }).run(), active?.h],
    ['Bulleted list', List, () => chain().toggleBulletList().run(), active?.ul],
    ['Numbered list', ListOrdered, () => chain().toggleOrderedList().run(), active?.ol],
    ['Quote', Quote, () => chain().toggleBlockquote().run(), active?.quote],
    ['Link', Link2, link, active?.link],
    ['Undo', Undo2, () => chain().undo().run(), undefined],
    ['Redo', Redo2, () => chain().redo().run(), undefined],
  ];
  return (
    <div
      className={cn(
        'rounded-md border border-line-strong bg-surface focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand',
        invalid && 'border-bad',
      )}
    >
      <div role="toolbar" aria-label="Text formatting" className="flex flex-wrap gap-0.5 border-b border-line p-1">
        {tools.map(([name, Icon, run, on]) => (
          <button
            key={name}
            type="button"
            aria-label={name}
            aria-pressed={on}
            onClick={run}
            className={cn(
              'grid size-8 cursor-pointer place-items-center rounded hover:bg-sunken',
              on && 'bg-brand-soft text-brand-strong',
            )}
          >
            <Icon className="size-4" aria-hidden />
          </button>
        ))}
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}
