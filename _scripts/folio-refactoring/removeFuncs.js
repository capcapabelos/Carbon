const fs = require('fs');

const path = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
let content = fs.readFileSync(path, 'utf8');

// Function to find a function block and remove it
const removeFunction = (funcName, isAsync = false) => {
    let funcStart = content.indexOf(`const ${funcName} = useCallback(`);
    if (funcStart === -1) {
        funcStart = content.indexOf(`const ${funcName} = ${isAsync ? 'async ' : ''}() =>`);
    }
    if (funcStart === -1) {
        funcStart = content.indexOf(`function ${funcName}(`);
    }
    if (funcStart === -1) return false;
    
    // We assume the function ends with '}, [...dependencies]);' or '};' for non-hooks
    let endStr1 = `}, [`;
    let endStr2 = `};`;
    
    let endIdx1 = content.indexOf(endStr1, funcStart);
    let endIdx2 = content.indexOf(endStr2, funcStart);
    
    let endIdx = -1;
    let endLen = 0;
    
    if (endIdx1 !== -1 && endIdx2 !== -1) {
        // find the matching closing bracket for endStr1
        let bracketEnd = content.indexOf(`]);`, endIdx1);
        if (bracketEnd !== -1 && bracketEnd < endIdx2) {
            endIdx = bracketEnd;
            endLen = 3;
        } else {
            endIdx = endIdx2;
            endLen = 2;
        }
    } else if (endIdx1 !== -1) {
        let bracketEnd = content.indexOf(`]);`, endIdx1);
        if (bracketEnd !== -1) {
            endIdx = bracketEnd;
            endLen = 3;
        }
    } else if (endIdx2 !== -1) {
        endIdx = endIdx2;
        endLen = 2;
    }
    
    if (endIdx !== -1) {
        content = content.substring(0, funcStart) + content.substring(endIdx + endLen);
        return true;
    }
    return false;
};

// Remove specific functions
removeFunction('insertBlock');
removeFunction('slashInsert');
removeFunction('handleSlashSelect');

// Fix handleBlur
content = content.replace(/if \(isDirty\.current\) \{ pendingSave\.current = true; flushSave\(\); \}/g, "if (isDirty.current) { flushSave(); }");

fs.writeFileSync(path, content);
console.log('Removed functions and fixed handleBlur.');
