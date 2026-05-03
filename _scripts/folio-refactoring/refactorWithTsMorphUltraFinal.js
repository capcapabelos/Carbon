const { Project, SyntaxKind } = require('ts-morph');

const project = new Project();
project.addSourceFileAtPath('E:/DATA/Ngoding/Node/original_pure.tsx');
const sourceFile = project.getSourceFileOrThrow('original_pure.tsx');

// The main component is FolioEditorInner
const folioInner = sourceFile.getFunction('FolioEditorInner');

// 1. Add hook imports at the top
sourceFile.addImportDeclarations([
  { moduleSpecifier: './hooks/useFolioAutosave', namedImports: ['useFolioAutosave'] },
  { moduleSpecifier: './hooks/useFolioBlockSystem', namedImports: ['useFolioBlockSystem'] },
  { moduleSpecifier: './hooks/useFolioSlashCommand', namedImports: ['useFolioSlashCommand'] },
  { moduleSpecifier: './hooks/useFolioFormat', namedImports: ['useFolioFormat', 'exec'] },
  { moduleSpecifier: './hooks/useFolioBacklinks', namedImports: ['useFolioBacklinks'] },
]);

// 2. Remove the old `exec` and `queryCmd` functions from the file
const execFunc = sourceFile.getFunction('exec');
if (execFunc) execFunc.remove();
const queryCmdFunc = sourceFile.getFunction('queryCmd');
if (queryCmdFunc) queryCmdFunc.remove();

// Also remove `SAVE_URL` and `SAVE_BEACON_URL`
const saveUrlDecl = sourceFile.getVariableStatement('SAVE_URL');
if (saveUrlDecl) saveUrlDecl.remove();
const saveBeaconUrlDecl = sourceFile.getVariableStatement('SAVE_BEACON_URL');
if (saveBeaconUrlDecl) saveBeaconUrlDecl.remove();


// 3. Remove all old states and refs from inside FolioEditorInner
const varsToRemove = [
  'blockType', 'saveStatus', 'isBold', 'isItalic', 'isUnderline', 'isStrike',
  'inboundLinks', 'outboundLinks', 'isFetchingLinks',
  'activeBlock', 'activeBlockEl', 'showBlockSidebar',
  'blockCounter', 'pendingOntologyBlockType', 'slashMenuOpen', 'slashMenuPos',
  'slashQuery', 'slashSelectedIdx', 'slashAnchorNode', 'slashStartOffset',
  'isDirty', 'pendingSave', 'saveTimer', 'savedSelRange'
];

const statements = folioInner.getStatements();
for (const stmt of statements) {
  if (stmt.getKind() === SyntaxKind.VariableStatement) {
    const text = stmt.getText();
    if (text.includes('useState') || text.includes('useRef')) {
       if (varsToRemove.some(v => text.includes(v))) {
          stmt.remove();
       }
    }
  }
}

// 4. Inject Hook calls
folioInner.insertStatements(0, `
  const savedSelRange = useRef<Range | null>(null);
  const { isBold, isItalic, isUnderline, isStrike, blockType, setBlockType, updateFormatState } = useFolioFormat();
  
  const {
    saveStatus, isDirty, triggerAutoSave, manualSave, snapshotContent, flushSave
  } = useFolioAutosave({ docId: doc.id, initialContent: doc.metadata?.content, userId, readOnly, editorRef });

  const {
    inboundLinks, outboundLinks, isFetchingLinks
  } = useFolioBacklinks(doc.id, activeSidebar);

  const {
    activeBlock, setActiveBlock, activeBlockEl, setActiveBlockEl, showBlockSidebar, setShowBlockSidebar,
    pendingOntologyBlockType, insertBlock, editorAPI, formatDate, renderLatex,
    updateBlock, handleEditorClick, handleDrop, handlePaste, handleResourceSelect, handleOntologySelect
  } = useFolioBlockSystem({ editorRef, savedSelRange, triggerAutoSave, setShowResourcePicker, setShowOntologyPicker, onNavigate, canvasAreaRef });

  const {
    slashMenuOpen, setSlashMenuOpen, slashMenuPos, slashQuery, slashSelectedIdx,
    slashAnchorNode, slashStartOffset, slashInsert, handleSlashSelect, setSlashSelectedIdx, setSlashQuery
  } = useFolioSlashCommand({ insertBlock, savedSelRange });
`);

// 5. Remove functions that moved to hooks
const funcsToRemove = [
  'getCleanContent', 'isSaving', 'latestContent', 'validateFolioContent',
  'snapshotContent', 'sendSave', 'flushSave', 'manualSave', 'triggerAutoSave',
  'doBeaconSave', 'updateFormatState', 'formatDate', 'renderLatex',
  'insertBlock', 'slashInsert', 'handleSlashSelect',
  'updateBlock', 'handleEditorClick', 'handleDrop', 'handlePaste', 'handleResourceSelect', 'handleOntologySelect'
];

for (const stmt of folioInner.getStatements()) {
   if (stmt.getKind() === SyntaxKind.VariableStatement) {
      const text = stmt.getText();
      if (funcsToRemove.some(f => text.includes(`const ${f} = `))) {
         stmt.remove();
      }
   }
}

// 6. Remove useEffects that moved to hooks
for (const stmt of folioInner.getStatements()) {
   if (stmt.getKind() === SyntaxKind.ExpressionStatement) {
      const text = stmt.getText();
      if (text.startsWith('useEffect(')) {
         if (text.includes('fetchBacklinks')) stmt.remove();
         else if (text.includes('updateFormatState')) stmt.remove();
         else if (text.includes('doBeaconSave') && text.includes('pagehide')) stmt.remove();
         else if (text.includes('eslint-disable-line react-hooks/exhaustive-deps') && text.includes('isMounted = false')) stmt.remove(); // Unmount cleanup
      }
   }
}

// 7. Fix handleBlur (remove pendingSave.current)
const handleBlurStmt = folioInner.getStatements().find(s => s.getText().includes('const handleBlur ='));
if (handleBlurStmt) {
   handleBlurStmt.replaceWithText(`
  const handleBlur = useCallback(() => {
    snapshotContent();
    if (isDirty.current) { flushSave(); }
  }, [flushSave, snapshotContent, isDirty]);
   `);
}

// Save back to FolioEditor.tsx
sourceFile.copy('E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx', { overwrite: true });
sourceFile.saveSync();
console.log('FolioEditor.tsx generated perfectly using ts-morph from original_pure.tsx!');

