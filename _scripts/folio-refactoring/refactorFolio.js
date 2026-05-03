import fs from 'fs';

const path = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
let content = fs.readFileSync(path, 'utf8');

// 1. Add Hook Imports
const importsToAdd = `
import { useFolioAutosave } from './hooks/useFolioAutosave';
import { useFolioBlockSystem } from './hooks/useFolioBlockSystem';
import { useFolioSlashCommand } from './hooks/useFolioSlashCommand';
import { useFolioFormat, exec } from './hooks/useFolioFormat';
import { useFolioBacklinks } from './hooks/useFolioBacklinks';
`;
content = content.replace(/(import .* from '\.\/sidebar.*';\n)/s, `$1${importsToAdd}`);

// 2. Remove old exec / queryCmd / SAVE_URL
content = content.replace(/function exec\(cmd: string, value\?: string\) \{ document\.execCommand\(cmd, false, value\); \}\nfunction queryCmd\(cmd: string\): boolean \{ return document\.queryCommandState\(cmd\); \}\n\n\/\/ Save endpoint\nconst SAVE_URL = '\/api\/pages\/save';\n/g, '');

// 3. Inject Hook Calls inside FolioEditorInner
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

content = content.replace(/(const savedSelRange = useRef<Range \| null>\(null\);\n)/, `$1\n${hooksCode}`);

// 4. Remove removed states
const statesToRemove = [
  "const [blockType, setBlockType] = useState('p');",
  "const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');",
  "const [isBold, setIsBold] = useState(false);",
  "const [isItalic, setIsItalic] = useState(false);",
  "const [isUnderline, setIsUnderline] = useState(false);",
  "const [isStrike, setIsStrike] = useState(false);",
  "const [inboundLinks, setInboundLinks] = useState<any[]>([]);",
  "const [outboundLinks, setOutboundLinks] = useState<any[]>([]);",
  "const [isFetchingLinks, setIsFetchingLinks] = useState(false);",
  "const [activeBlock, setActiveBlock] = useState<BlockData | null>(null);",
  "const [activeBlockEl, setActiveBlockEl] = useState<HTMLElement | null>(null);",
  "const [showBlockSidebar, setShowBlockSidebar] = useState(false);",
  "const blockCounter = useRef(0);",
  "const pendingOntologyBlockType = useRef<string>('object-property');",
  "const [slashMenuOpen, setSlashMenuOpen] = useState(false);",
  "const [slashMenuPos, setSlashMenuPos] = useState<{x:number;y:number}>({x:0,y:0});",
  "const [slashQuery, setSlashQuery] = useState('');",
  "const [slashSelectedIdx, setSlashSelectedIdx] = useState(0);",
  "const slashAnchorNode = useRef<Node | null>(null);",
  "const slashStartOffset = useRef<number>(0);",
  "const isDirty = useRef(false);",
  "const pendingSave = useRef(false);",
  "const saveTimer = useRef<NodeJS.Timeout | null>(null);"
];

for (let s of statesToRemove) {
  content = content.replace(s + "\n", "");
  content = content.replace("  " + s + "\n", "");
}

// 5. Remove functions 
const removeBlock = (startStr, endStr) => {
  const startIdx = content.indexOf(startStr);
  if (startIdx === -1) {
    console.log("NOT FOUND: ", startStr.substring(0, 30));
    return;
  }
  let endIdx = content.indexOf(endStr, startIdx);
  if (endIdx === -1) {
    console.log("END NOT FOUND for: ", startStr.substring(0, 30));
    return;
  }
  endIdx += endStr.length;
  content = content.substring(0, startIdx) + content.substring(endIdx);
};

// 5a. Autosave
removeBlock("// ── AUTOSAVE & SYNC ──", "}, [doBeaconSave, snapshotContent]);\n");
// 5b. Backlinks
removeBlock("// ── Fetch Backlinks ──", "}, [activeSidebar, doc.id]);\n");
// 5c. Formatting state
removeBlock("const updateFormatState = useCallback(() => {", "  }, []);\n");
removeBlock("useEffect(() => {\n    document.addEventListener('selectionchange', updateFormatState);", "  }, [updateFormatState]);\n");
// 5d. Block System
removeBlock("/** Format a date according to CurrentDate block settings */", "}, [insertBlock]);\n");
// 5e. Ontology handler
removeBlock("const handleOntologySelect = useCallback((selection: OntologySelection) => {", "}, [triggerAutoSave]);\n");

fs.writeFileSync(path.replace('.tsx', '_refactored.tsx'), content);
console.log('Done refactoring, saved to _refactored.tsx');
