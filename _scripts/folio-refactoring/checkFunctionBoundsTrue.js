const { Project } = require('ts-morph');
const project = new Project();
project.addSourceFileAtPath('E:/DATA/Ngoding/Node/original_utf8_true.tsx');
const sourceFile = project.getSourceFileOrThrow('original_utf8_true.tsx');
const folioInner = sourceFile.getFunction('FolioEditorInner');

if (folioInner) {
  console.log('FolioEditorInner starts at line: ' + folioInner.getStartLineNumber());
  console.log('FolioEditorInner ends at line: ' + folioInner.getEndLineNumber());
} else {
  console.log('FolioEditorInner not found');
}
