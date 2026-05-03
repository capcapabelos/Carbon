const fs = require('fs');

const path = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
let lines = fs.readFileSync(path, 'utf8').split('\n');

const findL = (regex) => lines.findIndex(l => regex.test(l));

// 1. Add Hook Imports
const importsToAdd = `
import { useFolioAutosave } from './hooks/useFolioAutosave';
import { useFolioBlockSystem } from './hooks/useFolioBlockSystem';
import { useFolioSlashCommand } from './hooks/useFolioSlashCommand';
import { useFolioFormat, exec } from './hooks/useFolioFormat';
import { useFolioBacklinks } from './hooks/useFolioBacklinks';
`;
const sidebarImportIdx = findL(/import .* from '\.\/sidebar.*';/);
if (sidebarImportIdx > -1) {
    lines.splice(sidebarImportIdx + 1, 0, importsToAdd);
}

// 2. Remove exec / queryCmd / SAVE_URL
const execIdx = findL(/function exec\(cmd: string/);
if (execIdx > -1) lines.splice(execIdx, 1);
const queryCmdIdx = findL(/function queryCmd\(cmd: string\)/);
if (queryCmdIdx > -1) lines.splice(queryCmdIdx, 1);
const saveUrlIdx = findL(/const SAVE_URL = '\/api\/pages\/save';/);
if (saveUrlIdx > -1) {
  lines.splice(saveUrlIdx, 1);
  if (lines[saveUrlIdx - 1].includes('Save endpoint')) lines.splice(saveUrlIdx - 1, 1);
}

// 3. Inject Hook Calls
const hooksCode = `
  const { isBold, isItalic, isUnderline, isStrike, blockType, setBlockType, updateFormatState } = useFolioFormat();
  
  const {
    saveStatus, isDirty, triggerAutoSave, manualSave, snapshotContent, flushSave
  } = useFolioAutosave({ docId: doc.id, initialContent: doc.metadata?.content, userId, readOnly, editorRef });

  const {
    inboundLinks, outboundLinks, isFetchingLinks
  } = useFolioBacklinks(doc.id, activeSidebar);

  const {
    activeBlock, setActiveBlock, activeBlockEl, setActiveBlockEl, showBlockSidebar, setShowBlockSidebar,
    pendingOntologyBlockType, insertBlock, editorAPI, formatDate, renderLatex
  } = useFolioBlockSystem({ editorRef, savedSelRange, triggerAutoSave, setShowResourcePicker, setShowOntologyPicker });

  const {
    slashMenuOpen, setSlashMenuOpen, slashMenuPos, slashQuery, slashSelectedIdx,
    slashAnchorNode, slashStartOffset, slashInsert, handleSlashSelect, setSlashSelectedIdx, setSlashQuery
  } = useFolioSlashCommand({ insertBlock, savedSelRange });
`;
const selRangeIdx = findL(/const savedSelRange = useRef<Range \| null>\(null\);/);
if (selRangeIdx > -1) {
  lines.splice(selRangeIdx + 1, 0, hooksCode);
}

// 4. Remove removed states
const statesToRemove = [
  /const \[blockType, setBlockType\] = useState/,
  /const \[saveStatus, setSaveStatus\] = useState/,
  /const \[isBold, setIsBold\] = useState/,
  /const \[isItalic, setIsItalic\] = useState/,
  /const \[isUnderline, setIsUnderline\] = useState/,
  /const \[isStrike, setIsStrike\] = useState/,
  /const \[inboundLinks, setInboundLinks\] = useState/,
  /const \[outboundLinks, setOutboundLinks\] = useState/,
  /const \[isFetchingLinks, setIsFetchingLinks\] = useState/,
  /const \[activeBlock, setActiveBlock\] = useState/,
  /const \[activeBlockEl, setActiveBlockEl\] = useState/,
  /const \[showBlockSidebar, setShowBlockSidebar\] = useState/,
  /const blockCounter = useRef/,
  /const pendingOntologyBlockType = useRef/,
  /const \[slashMenuOpen, setSlashMenuOpen\] = useState/,
  /const \[slashMenuPos, setSlashMenuPos\] = useState/,
  /const \[slashQuery, setSlashQuery\] = useState/,
  /const \[slashSelectedIdx, setSlashSelectedIdx\] = useState/,
  /const slashAnchorNode = useRef/,
  /const slashStartOffset = useRef/,
  /const isDirty = useRef/,
  /const pendingSave = useRef/,
  /const saveTimer = useRef/
];
lines = lines.filter(l => !statesToRemove.some(r => r.test(l)));

// 5. Remove blocks
const removeRange = (startRe, endRe) => {
    const s = findL(startRe);
    if (s === -1) return false;
    let e = lines.findIndex((l, i) => i > s && endRe.test(l));
    if (e === -1) return false;
    lines.splice(s, e - s + 1);
    return true;
};

// 5a. getCleanContent, isSaving, latestContent, validateFolioContent, snapshotContent, sendSave, flushSave, manualSave, triggerAutoSave, doBeaconSave
// From `const getCleanContent` down to `}, \[doBeaconSave, snapshotContent\]\);` (which is end of pagehide)
// Then React Unmount hook.
const saveStart = findL(/const getCleanContent =/);
const unmountEnd = lines.findIndex((l, i) => i > saveStart && l.includes('eslint-disable-line react-hooks/exhaustive-deps'));
if (saveStart > -1 && unmountEnd > -1) {
    lines.splice(saveStart, unmountEnd - saveStart + 1);
}

// 5b. Backlinks block
removeRange(/Promise\.all\(\[/, /isMounted = false; };/);

// 5c. Formatting state
removeRange(/const updateFormatState = useCallback/, /document\.removeEventListener\('selectionchange', updateFormatState\);/);

// 5d. Block system methods (formatDate, renderLatex, iconSvg - wait iconSvg is outside. buildChecklistItem, etc)
// Wait, formatDate is `const formatDate = useCallback`
// renderLatex is `const renderLatex = useCallback`
// buildChecklistItem etc.
// Let's remove from `const formatDate =` to `const handleSlashSelect =` (which is end of Slash command logic)
// Actually we need to keep handleInput, so remove up to handleOntologySelect's end!
const formatDateStart = findL(/const formatDate =/);
const ontologySelectEnd = lines.findIndex((l, i) => i > formatDateStart && l.match(/}, \[triggerAutoSave\]\);/));
if (formatDateStart > -1 && ontologySelectEnd > -1) {
    lines.splice(formatDateStart, ontologySelectEnd - formatDateStart + 1);
}

// Write back
fs.writeFileSync(path.replace('.tsx', '_refactored.tsx'), lines.join('\n'));
console.log('Saved to _refactored.tsx');
