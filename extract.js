const fs = require('fs');
const path = require('path');

const folioPath = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
const blocksDir = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/blocks';

let content = fs.readFileSync(folioPath, 'utf8');

function extractBuilder(name) {
  // Uses a stack to find matching brackets
  const startStr = `const ${name} = useCallback((wrapper`;
  const idx = content.indexOf(startStr);
  if (idx === -1) return null;
  
  let openBraces = 0;
  let inString = false;
  let inTemplate = false;
  let escape = false;
  let startBraceIdx = -1;
  let endIdx = -1;
  
  for (let i = idx; i < content.length; i++) {
    const char = content[i];
    
    if (escape) {
      escape = false;
      continue;
    }
    
    if (char === '\\') {
      escape = true;
      continue;
    }
    
    if (inString) {
      if (char === inString) inString = false;
      continue;
    }
    
    if (inTemplate) {
      if (char === '`') inTemplate = false;
      continue;
    }
    
    if (char === '\'' || char === '"') {
      inString = char;
      continue;
    }
    
    if (char === '`') {
      inTemplate = true;
      continue;
    }
    
    if (char === '{') {
      if (openBraces === 0) startBraceIdx = i;
      openBraces++;
    } else if (char === '}') {
      openBraces--;
      if (openBraces === 0) {
        // We found the end of the function body!
        // Now find the end of the useCallback closing '}, []);'
        const closeStr = content.substring(i, i + 15);
        const match = closeStr.match(/\}\s*,\s*\[.*?\]\s*\);/);
        if (match) {
          endIdx = i + match[0].length;
          break;
        }
      }
    }
  }
  
  if (endIdx !== -1) {
    const block = content.substring(idx, endIdx);
    content = content.substring(0, idx) + content.substring(endIdx);
    return block;
  }
  return null;
}

// Builders
const imageBuilder = extractBuilder('buildImageDOM');
const videoBuilder = extractBuilder('buildVideoDOM');
const checklistBuilder = extractBuilder('buildChecklistDOM');
const calloutBuilder = extractBuilder('buildCalloutDOM');
const quoteBuilder = extractBuilder('buildQuoteDOM');
const toggleBuilder = extractBuilder('buildToggleDOM');
const codeBlockBuilder = extractBuilder('buildCodeBlockDOM');
const mathBuilder = extractBuilder('buildMathEquationDOM');
const fileBuilder = extractBuilder('buildFileDOM');
const bookmarkBuilder = extractBuilder('buildBookmarkDOM');
const mermaidBuilder = extractBuilder('buildMermaidDOM');
const chartBuilder = extractBuilder('buildChartDOM');
const columnsBuilder = extractBuilder('buildColumnsDOM');

function convertToFunction(builderStr, name) {
  if (!builderStr) return '';
  let str = builderStr.replace(new RegExp(`const ${name} = useCallback\\(\\((.*?)\\) => \\{`), `export function ${name}($1, editorAPI: BlockEditorAPI) {`);
  // Just in case replace didn't work fully:
  if (str.startsWith('const ')) {
     str = str.replace(`const ${name} = useCallback((wrapper: HTMLElement, settings: any) => {`, `export function ${name}(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {`);
  }
  
  str = str.replace(/,\s*\[.*?\]\s*\);$/, '');
  
  str = str.replace(/setActiveBlock\(/g, 'editorAPI.setActiveBlock(');
  str = str.replace(/setActiveBlockEl\(/g, 'editorAPI.setActiveBlockEl(');
  str = str.replace(/setShowBlockSidebar\(/g, 'editorAPI.setShowBlockSidebar(');
  str = str.replace(/triggerAutoSave\(/g, 'editorAPI.triggerAutoSave(');
  str = str.replace(/renderLatex\(/g, 'editorAPI.renderLatex(');
  
  return str;
}

const imgFn = convertToFunction(imageBuilder, 'buildImageDOM');
const vidFn = convertToFunction(videoBuilder, 'buildVideoDOM');
const fileFn = convertToFunction(fileBuilder, 'buildFileDOM');
const bookmarkFn = convertToFunction(bookmarkBuilder, 'buildBookmarkDOM');
const mermaidFn = convertToFunction(mermaidBuilder, 'buildMermaidDOM');
const chartFn = convertToFunction(chartBuilder, 'buildChartDOM');
const checklistFn = convertToFunction(checklistBuilder, 'buildChecklistDOM');
const calloutFn = convertToFunction(calloutBuilder, 'buildCalloutDOM');
const quoteFn = convertToFunction(quoteBuilder, 'buildQuoteDOM');
const toggleFn = convertToFunction(toggleBuilder, 'buildToggleDOM');
const codeBlockFn = convertToFunction(codeBlockBuilder, 'buildCodeBlockDOM');
const mathFn = convertToFunction(mathBuilder, 'buildMathEquationDOM');
const columnsFn = convertToFunction(columnsBuilder, 'buildColumnsDOM');

fs.writeFileSync(path.join(blocksDir, 'ImageBlock.ts'), `import { BlockEditorAPI } from './types';\n\n${imgFn}`);
fs.writeFileSync(path.join(blocksDir, 'VideoBlock.ts'), `import { BlockEditorAPI } from './types';\n\n${vidFn}`);
fs.writeFileSync(path.join(blocksDir, 'ToggleBlock.ts'), `import { BlockEditorAPI, ToggleSettings } from './types';\n\n${toggleFn}`);
fs.writeFileSync(path.join(blocksDir, 'CalloutBlock.ts'), `import { BlockEditorAPI, CalloutSettings } from './types';\n\n${calloutFn}`);
fs.writeFileSync(path.join(blocksDir, 'MermaidBlock.ts'), `import { BlockEditorAPI } from './types';\n\n${mermaidFn}`);

fs.writeFileSync(path.join(blocksDir, 'BasicBlocks.ts'), `
import { BlockEditorAPI, QuoteSettings, CodeBlockSettings, MathEquationSettings } from './types';

${fileFn}
${bookmarkFn}
${chartFn}
${checklistFn}
${quoteFn}
${codeBlockFn}
${mathFn}
${columnsFn}
`);

content = content.replace(/buildImageDOM\(([^)]+)\)/g, 'buildImageDOM($1, editorAPI)');
content = content.replace(/buildVideoDOM\(([^)]+)\)/g, 'buildVideoDOM($1, editorAPI)');
content = content.replace(/buildToggleDOM\(([^)]+)\)/g, 'buildToggleDOM($1, editorAPI)');
content = content.replace(/buildCalloutDOM\(([^)]+)\)/g, 'buildCalloutDOM($1, editorAPI)');
content = content.replace(/buildMermaidDOM\(([^)]+)\)/g, 'buildMermaidDOM($1, editorAPI)');
content = content.replace(/buildFileDOM\(([^)]+)\)/g, 'buildFileDOM($1, editorAPI)');
content = content.replace(/buildBookmarkDOM\(([^)]+)\)/g, 'buildBookmarkDOM($1, editorAPI)');
content = content.replace(/buildChartDOM\(([^)]+)\)/g, 'buildChartDOM($1, editorAPI)');
content = content.replace(/buildChecklistDOM\(([^)]+)\)/g, 'buildChecklistDOM($1, editorAPI)');
content = content.replace(/buildQuoteDOM\(([^)]+)\)/g, 'buildQuoteDOM($1, editorAPI)');
content = content.replace(/buildCodeBlockDOM\(([^)]+)\)/g, 'buildCodeBlockDOM($1, editorAPI)');
content = content.replace(/buildMathEquationDOM\(([^)]+)\)/g, 'buildMathEquationDOM($1, editorAPI)');
content = content.replace(/buildColumnsDOM\(([^)]+)\)/g, 'buildColumnsDOM($1, editorAPI)');

// Fix the recursive calls which now have api added: buildImageDOM(wrapper, newSettings, editorAPI, editorAPI)
content = content.replace(/, editorAPI, editorAPI\)/g, ', editorAPI)');

const imports = `
import { BlockEditorAPI } from './blocks/types';
import { buildImageDOM } from './blocks/ImageBlock';
import { buildVideoDOM } from './blocks/VideoBlock';
import { buildToggleDOM } from './blocks/ToggleBlock';
import { buildCalloutDOM } from './blocks/CalloutBlock';
import { buildMermaidDOM } from './blocks/MermaidBlock';
import { buildFileDOM, buildBookmarkDOM, buildChartDOM, buildChecklistDOM, buildQuoteDOM, buildCodeBlockDOM, buildMathEquationDOM, buildColumnsDOM } from './blocks/BasicBlocks';
`;

content = content.replace(/import React.*?;/, (match) => match + imports);

// Also we need to inject editorAPI in FolioEditor
const apiDecl = `
  const editorAPI: BlockEditorAPI = useMemo(() => ({
    setActiveBlock,
    setActiveBlockEl,
    setShowBlockSidebar,
    triggerAutoSave,
    renderLatex
  }), [setActiveBlock, setActiveBlockEl, setShowBlockSidebar, triggerAutoSave, renderLatex]);
`;

content = content.replace('const handleInput = useCallback(() => {', apiDecl + '\n  const handleInput = useCallback(() => {');

fs.writeFileSync(folioPath, content);
console.log('Extraction complete');
