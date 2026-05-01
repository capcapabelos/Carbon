const fs = require('fs');
const file = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/blocks/BlockPicker.tsx';
let content = fs.readFileSync(file, 'utf8');

const doInsertReplacement = `  const doInsert = useCallback(() => {
    if (!selectedId) return;
    if (selectedId === 'table') {
      onInsert(selectedId, { rows: tableRows, cols: tableCols });
    } else if (selectedId === 'image') {
      const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/*';
      input.onchange = (ev) => {
        const file = (ev.target).files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (re) => {
          onInsert('image', { url: re.target?.result, layout: 'inline' });
        };
        reader.readAsDataURL(file);
      };
      input.click();
    } else {
      onInsert(selectedId);
    }
  }, [selectedId, onInsert, tableRows, tableCols]);`;

content = content.replace(/  const doInsert = useCallback\(\(\) => \{[\s\S]*?\}, \[selectedId, onInsert, tableRows, tableCols\]\);/, doInsertReplacement);

// Fix double click as well
content = content.replace(/if \(block\.id === 'table'\) \{\s*onInsert\(block\.id, \{ rows: tableRows, cols: tableCols \}\);\s*\} else \{\s*onInsert\(block\.id\);\s*\}/,
`if (block.id === 'table') {
                        onInsert(block.id, { rows: tableRows, cols: tableCols });
                      } else if (block.id === 'image') {
                        const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/*';
                        input.onchange = (ev) => {
                          const file = (ev.target).files?.[0];
                          if (!file) return;
                          const reader = new FileReader();
                          reader.onload = (re) => {
                            onInsert('image', { url: re.target?.result, layout: 'inline' });
                          };
                          reader.readAsDataURL(file);
                        };
                        input.click();
                      } else {
                        onInsert(block.id);
                      }`);

fs.writeFileSync(file, content);
