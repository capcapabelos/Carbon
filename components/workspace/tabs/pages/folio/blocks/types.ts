export interface BlockEditorAPI {
  setActiveBlock: (block: any) => void;
  setActiveBlockEl: (el: HTMLElement | null) => void;
  setShowBlockSidebar: (show: boolean) => void;
  triggerAutoSave: () => void;
  renderLatex: (expr: string) => string;
}

export { type QuoteSettings } from '../sidebar/QuoteConfig';
export { type ToggleSettings } from '../sidebar/ToggleConfig';
export { type CalloutSettings } from '../sidebar/CalloutConfig';
export { type CodeBlockSettings } from '../sidebar/CodeBlockConfig';
export { type MathEquationSettings } from '../sidebar/MathEquationConfig';
