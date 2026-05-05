import { useState, useCallback, useEffect } from 'react';

// Help functions for document formatting
export function exec(cmd: string, value?: string) { document.execCommand(cmd, false, value); }
export function queryCmd(cmd: string): boolean { return document.queryCommandState(cmd); }

const BLOCKS = [
  { id: 'p', label: 'Paragraph', tag: 'P' },
  { id: 'h1', label: 'Large Heading', tag: 'H1' },
  { id: 'h2', label: 'Medium Heading', tag: 'H2' },
  { id: 'h3', label: 'Small Heading', tag: 'H3' },
  { id: 'blockquote', label: 'Block Quote', tag: 'BLOCKQUOTE' },
  { id: 'pre', label: 'Code Block', tag: 'PRE' },
];

export function useFolioFormat() {
  const [isBold, setIsBold] = useState(false);
  const [isItalic, setIsItalic] = useState(false);
  const [isUnderline, setIsUnderline] = useState(false);
  const [isStrike, setIsStrike] = useState(false);
  const [blockType, setBlockType] = useState('p');

  const updateFormatState = useCallback(() => {
    setIsBold(queryCmd('bold'));
    setIsItalic(queryCmd('italic'));
    setIsUnderline(queryCmd('underline'));
    setIsStrike(queryCmd('strikeThrough'));
    
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      let node: Node | null = sel.anchorNode;
      while (node) {
        if (node.nodeType === 1) {
          const el = node as HTMLElement;
          if (el.contentEditable === 'true') break;
          const match = BLOCKS.find(b => b.tag === el.tagName);
          if (match) { setBlockType(match.id); return; }
        }
        node = node.parentNode;
      }
      setBlockType('p');
    }
  }, []);

  useEffect(() => {
    document.addEventListener('selectionchange', updateFormatState);
    return () => document.removeEventListener('selectionchange', updateFormatState);
  }, [updateFormatState]);

  return {
    isBold,
    isItalic,
    isUnderline,
    isStrike,
    blockType,
    setBlockType,
    updateFormatState
  };
}
