const { Project, SyntaxKind } = require('ts-morph');
const project = new Project();
project.addSourceFileAtPath('E:/DATA/Ngoding/Node/original_pure.tsx');
const sourceFile = project.getSourceFileOrThrow('original_pure.tsx');
const folioInner = sourceFile.getFunction('FolioEditorInner');
const stmts = folioInner.getStatements();
const handleDropStmt = stmts.find(s => s.getText().includes('handleDrop'));
if (handleDropStmt) {
  console.log('handleDrop found. Kind: ' + handleDropStmt.getKindName());
  console.log('Text prefix: ' + handleDropStmt.getText().substring(0, 50));
} else {
  console.log('handleDrop not found at top level!');
}
