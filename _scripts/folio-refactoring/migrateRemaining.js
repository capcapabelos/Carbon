const { Project, SyntaxKind } = require('ts-morph');
const project = new Project();
project.addSourceFileAtPath('E:/DATA/Ngoding/Node/original_utf8_true.tsx');
project.addSourceFileAtPath('E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/hooks/useFolioBlockSystem.ts');

const sourceFile = project.getSourceFileOrThrow('original_utf8_true.tsx');
const hookFile = project.getSourceFileOrThrow('useFolioBlockSystem.ts');

const folioInner = sourceFile.getFunction('FolioEditorInner');
const hookFunc = hookFile.getFunction('useFolioBlockSystem');

// 1. Add missing dependencies to useFolioBlockSystem params
// Need to add onNavigate and canvasAreaRef
const hookParams = hookFunc.getParameters()[0];
if (hookParams) {
  const typeLiteral = hookParams.getTypeNode();
  if (typeLiteral && typeLiteral.getKind() === SyntaxKind.TypeLiteral) {
    if (!typeLiteral.getProperty('onNavigate')) {
      typeLiteral.addProperty({ name: 'onNavigate?', type: '(navTarget: any) => void' });
    }
    if (!typeLiteral.getProperty('canvasAreaRef')) {
      typeLiteral.addProperty({ name: 'canvasAreaRef', type: 'React.RefObject<HTMLDivElement>' });
    }
  }
  
  const objectBinding = hookParams.getNameNode();
  if (objectBinding && objectBinding.getKind() === SyntaxKind.ObjectBindingPattern) {
    if (!objectBinding.getElements().find(e => e.getName() === 'onNavigate')) {
      objectBinding.addBindingElement({ name: 'onNavigate' });
    }
    if (!objectBinding.getElements().find(e => e.getName() === 'canvasAreaRef')) {
      objectBinding.addBindingElement({ name: 'canvasAreaRef' });
    }
  }
}

// 2. Extract functions from FolioEditorInner and insert them into useFolioBlockSystem
const funcsToMove = [
  'updateBlock', 'handleEditorClick', 'handleDrop', 'handlePaste', 'handleResourceSelect', 'handleOntologySelect'
];

let lastInsertPos = hookFunc.getStatements().findIndex(s => s.getText().includes('return {'));
if (lastInsertPos === -1) lastInsertPos = hookFunc.getStatements().length;

for (const stmt of folioInner.getStatements()) {
  if (stmt.getKind() === SyntaxKind.VariableStatement) {
    const text = stmt.getText();
    for (const f of funcsToMove) {
      if (text.includes(`const ${f} = `)) {
        hookFunc.insertStatements(lastInsertPos, text);
        lastInsertPos++;
      }
    }
  }
}

// 3. Add to the return object of useFolioBlockSystem
const returnStmt = hookFunc.getStatements().find(s => s.getKind() === SyntaxKind.ReturnStatement);
if (returnStmt) {
  const returnExpr = returnStmt.getExpression();
  if (returnExpr && returnExpr.getKind() === SyntaxKind.ObjectLiteralExpression) {
    for (const f of funcsToMove) {
      if (!returnExpr.getProperty(f)) {
        returnExpr.addPropertyAssignment({ name: f, initializer: f });
      }
    }
  }
}

hookFile.saveSync();
console.log('Successfully migrated remaining handlers to useFolioBlockSystem!');
