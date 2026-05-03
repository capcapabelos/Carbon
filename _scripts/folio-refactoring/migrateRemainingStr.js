const fs = require('fs');
let hookSrc = fs.readFileSync('components/workspace/tabs/pages/folio/hooks/useFolioBlockSystem.ts', 'utf8');
let origSrc = fs.readFileSync('original_utf8_true.tsx', 'utf8');

// 1. Add `onNavigate` and `canvasAreaRef` to useFolioBlockSystem params
hookSrc = hookSrc.replace(/setShowOntologyPicker: \(show: boolean\) => void;\n}\)/, 
  "setShowOntologyPicker: (show: boolean) => void;\n  onNavigate?: (navTarget: any) => void;\n  canvasAreaRef: React.RefObject<HTMLDivElement>;\n})");

hookSrc = hookSrc.replace(/setShowResourcePicker,\n  setShowOntologyPicker\n}: {/, 
  "setShowResourcePicker,\n  setShowOntologyPicker,\n  onNavigate,\n  canvasAreaRef\n}: {");

// 2. Extract functions from original_utf8_true.tsx using regex
function extractFunction(name) {
  const startRegex = new RegExp(`const ${name} = useCallback\\(\\(.*\\) => \\{`);
  const match = origSrc.match(startRegex);
  if (!match) {
    console.log(`Could not find ${name}`);
    return '';
  }
  let startIndex = match.index;
  let endIndex = -1;
  let braceCount = 0;
  let started = false;
  
  for (let i = startIndex; i < origSrc.length; i++) {
    if (origSrc[i] === '{') {
      braceCount++;
      started = true;
    } else if (origSrc[i] === '}') {
      braceCount--;
    }
    
    if (started && braceCount === 0) {
      // Find the closing array `}, [...]);`
      const endMatch = origSrc.slice(i).match(/^\}[^;]*;/);
      if (endMatch) {
        endIndex = i + endMatch[0].length;
      } else {
        endIndex = i + 1;
      }
      break;
    }
  }
  
  return origSrc.slice(startIndex, endIndex);
}

const funcs = ['updateBlock', 'handleEditorClick', 'handleDrop', 'handlePaste', 'handleResourceSelect', 'handleOntologySelect'];
let injectedStr = '\n';
for (const f of funcs) {
  injectedStr += `\n  /** Migrated ${f} */\n` + extractFunction(f) + '\n';
}

// 3. Inject before the return statement
hookSrc = hookSrc.replace(/return \{/, injectedStr + '\n  return {');

// 4. Expose the new functions in the return object
hookSrc = hookSrc.replace(/renderLatex\n  \};/, "renderLatex,\n    " + funcs.join(',\n    ') + "\n  };");

fs.writeFileSync('components/workspace/tabs/pages/folio/hooks/useFolioBlockSystem.ts', hookSrc, 'utf8');
console.log('Hook updated manually via string manipulation.');
