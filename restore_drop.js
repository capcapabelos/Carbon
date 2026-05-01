const fs = require('fs');
const file = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
let content = fs.readFileSync(file, 'utf8');

const handleDropCode = `  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();

    // 1. Check for File Drop
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (file.type.indexOf('image') !== -1) {
          const reader = new FileReader();
          reader.onload = (re) => {
            const base64 = re.target?.result as string;
            insertBlock('image', { url: base64, layout: 'inline' });
          };
          reader.readAsDataURL(file);
        }
      }
      return;
    }

    // 2. Check for internal block drag
    const dragData = e.dataTransfer.getData('application/folio-block');
    if (!dragData) return;

    try {
      const { blockId } = JSON.parse(dragData);
      const editor = editorRef.current;
      if (!editor) return;

      const draggedEl = editor.querySelector(\`[data-block-id="\${blockId}"]\`);
      if (!draggedEl) return;

      const children = Array.from(editor.children);
      let targetEl = null;
      for (const child of children) {
        const rect = child.getBoundingClientRect();
        if (e.clientY < rect.top + rect.height / 2) {
          targetEl = child;
          break;
        }
      }

      if (targetEl && targetEl !== draggedEl) {
        editor.insertBefore(draggedEl, targetEl);
      } else if (!targetEl) {
        editor.appendChild(draggedEl);
      }
      triggerAutoSave();
    } catch { }
  }, [triggerAutoSave, insertBlock]);`;

content = content.replace('  // ════════════════════════════════════════════════════════════\n  // RENDER', handleDropCode + '\n\n  // ════════════════════════════════════════════════════════════\n  // RENDER');

fs.writeFileSync(file, content);
