const fs = require('fs');
const file = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
let t = fs.readFileSync(file, 'utf8');

const markerStart = '  /** Validate and clean content before saving */';
const markerEnd = '  }, []);\n\n  /** Update the content snapshot (called on every input) */';
// Handle varying line endings
const endMarkerA = '  }, []);\r\n\r\n  /** Update the content snapshot (called on every input) */';
const endMarkerB = '  }, []);\n\n  /** Update the content snapshot (called on every input) */';

const idxStart = t.indexOf(markerStart);
let idxEnd = t.indexOf(endMarkerA, idxStart);
if (idxEnd === -1) idxEnd = t.indexOf(endMarkerB, idxStart);

if (idxStart === -1 || idxEnd === -1) {
  console.log('Could not find validateFolioContent boundaries');
  process.exit(1);
}

const newFunction = `  /** Validate and clean content before saving */
  const validateFolioContent = useCallback((htmlString: string): string => {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(htmlString, 'text/html');

      // 1. Strip all scripts
      const scripts = doc.querySelectorAll('script');
      scripts.forEach(s => s.remove());

      const allowedBlocks = ['quote', 'toggle', 'code-block', 'math-equation', 'table', 'checklist', 'page-break', 'callout', 'image', 'video', 'file', 'bookmark', 'mermaid', 'chart', 'columns', 'current-date', 'resource-link', 'object-property', 'object-media'];

      // 2. Validate block schema
      const blocks = doc.querySelectorAll('[data-block-id]');
      blocks.forEach(block => {
        const type = block.getAttribute('data-block-type');
        
        // Remove unknown blocks
        if (!type || !allowedBlocks.includes(type)) {
          block.remove();
          return;
        }

        // Validate settings schema
        const settingsStr = block.getAttribute('data-block-settings');
        if (settingsStr) {
          try {
            const settings = JSON.parse(settingsStr);
            // Basic schema checks based on block type
            if (['image', 'video', 'file', 'bookmark'].includes(type) && settings.url === undefined) {
              block.remove(); // Malformed media block
              return;
            }
            if (type === 'math-equation' && typeof settings.expression !== 'string') {
               block.setAttribute('data-block-settings', JSON.stringify({ expression: '' }));
            }
          } catch (e) {
            // Malformed JSON — remove block to prevent corruption
            block.remove();
            return;
          }
        }

        // Clean up UI state
        block.setAttribute('data-block-selected', 'false');
        block.removeAttribute('data-math-editing');
      });

      return doc.body.innerHTML;
    } catch {
      return htmlString;
    }
  }, []);

  /** Update the content snapshot (called on every input) */`;

t = t.substring(0, idxStart) + newFunction + t.substring(idxEnd + (idxEnd === t.indexOf(endMarkerA, idxStart) ? endMarkerA.length : endMarkerB.length));

fs.writeFileSync(file, t);
console.log('Schema validation applied!');
