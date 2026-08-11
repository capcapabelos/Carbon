// app/(app)/[slug]/notebooks/components/monacoCarbonTheme.ts
//
// Carbon-derived Monaco theme, duplicated verbatim from
// components/workspace/tabs/editor-carbon/CarbonSqlEditor.tsx rather than
// imported from it — deliberate, so this route never has to touch (or be
// broken by changes to) the SQL editor. If Carbon's palette changes, both
// copies need resyncing by hand.
import type { Monaco } from '@monaco-editor/react';

const SYNTAX_DARK = {
  comment: '6f6f6f', keyword: 'be95ff', operator: '3ddbd9', string: '6fdc8c',
  number: 'ff832b', predefined: '78a9ff', type: '33b1ff', identifier: 'f4f4f4',
  delimiter: '8d8d8d', variable: 'ff7eb6',
};
const SYNTAX_LIGHT = {
  comment: '6f6f6f', keyword: '8a3ffc', operator: '007d79', string: '198038',
  number: 'ba4e00', predefined: '0f62fe', type: '00539a', identifier: '161616',
  delimiter: '525252', variable: 'd02670',
};

function syntaxRules(c: typeof SYNTAX_DARK) {
  return [
    { token: '', foreground: c.identifier },
    { token: 'comment', foreground: c.comment, fontStyle: 'italic' },
    { token: 'keyword', foreground: c.keyword, fontStyle: 'bold' },
    { token: 'operator.sql', foreground: c.operator },
    { token: 'string', foreground: c.string },
    { token: 'string.sql', foreground: c.string },
    { token: 'number', foreground: c.number },
    { token: 'predefined.sql', foreground: c.predefined },
    { token: 'type', foreground: c.type },
    { token: 'identifier', foreground: c.identifier },
    { token: 'delimiter', foreground: c.delimiter },
    { token: 'variable', foreground: c.variable },
  ];
}

export function defineCarbonMonacoThemes(monaco: Monaco) {
  monaco.editor.defineTheme('carbon-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: syntaxRules(SYNTAX_DARK),
    colors: {
      'editor.background': '#161616',
      'editor.foreground': '#f4f4f4',
      'editorGutter.background': '#161616',
      'editorLineNumber.foreground': '#6f6f6f',
      'editorLineNumber.activeForeground': '#f4f4f4',
      'editor.selectionBackground': '#393939',
      'editor.lineHighlightBackground': '#262626',
      'editorCursor.foreground': '#f4f4f4',
      'editorWhitespace.foreground': '#393939',
      'editorIndentGuide.background1': '#262626',
      'editorIndentGuide.activeBackground1': '#525252',
      'editor.selectionHighlightBackground': '#39393980',
      'editorSuggestWidget.background': '#262626',
      'editorSuggestWidget.border': '#525252',
      'editorSuggestWidget.selectedBackground': '#393939',
      'editorSuggestWidget.highlightForeground': '#78a9ff',
      'editorHoverWidget.background': '#262626',
      'editorHoverWidget.border': '#525252',
      'input.background': '#262626',
      'input.border': '#6f6f6f',
      'input.foreground': '#f4f4f4',
      focusBorder: '#ffffff',
      'scrollbar.shadow': '#00000000',
      'scrollbarSlider.background': '#52525280',
      'scrollbarSlider.hoverBackground': '#6f6f6f80',
      'scrollbarSlider.activeBackground': '#8d8d8d80',
    },
  });

  monaco.editor.defineTheme('carbon-light', {
    base: 'vs',
    inherit: true,
    rules: syntaxRules(SYNTAX_LIGHT),
    colors: {
      'editor.background': '#ffffff',
      'editor.foreground': '#161616',
      'editorGutter.background': '#ffffff',
      'editorLineNumber.foreground': '#a8a8a8',
      'editorLineNumber.activeForeground': '#161616',
      'editor.selectionBackground': '#e0e0e0',
      'editor.lineHighlightBackground': '#f4f4f4',
      'editorCursor.foreground': '#161616',
      'editorWhitespace.foreground': '#e0e0e0',
      'editorIndentGuide.background1': '#e0e0e0',
      'editorIndentGuide.activeBackground1': '#a8a8a8',
      'editor.selectionHighlightBackground': '#e0e0e080',
      'editorSuggestWidget.background': '#f4f4f4',
      'editorSuggestWidget.border': '#e0e0e0',
      'editorSuggestWidget.selectedBackground': '#e0e0e0',
      'editorSuggestWidget.highlightForeground': '#0f62fe',
      'editorHoverWidget.background': '#f4f4f4',
      'editorHoverWidget.border': '#e0e0e0',
      'input.background': '#f4f4f4',
      'input.border': '#8d8d8d',
      'input.foreground': '#161616',
      focusBorder: '#0f62fe',
      'scrollbar.shadow': '#00000000',
      'scrollbarSlider.background': '#8d8d8d50',
      'scrollbarSlider.hoverBackground': '#6f6f6f50',
      'scrollbarSlider.activeBackground': '#52525250',
    },
  });
}
