const fs = require('fs');
let hookSrc = fs.readFileSync('components/workspace/tabs/pages/folio/hooks/useFolioBlockSystem.ts', 'utf8');

// 1. Add imports
const importAdditions = `
import { renderToStaticMarkup } from 'react-dom/server';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import type { ResourceItem, OntologySelection } from '../blocks';
`;
hookSrc = hookSrc.replace(/import \{ LaTeXSettings \} from '\.\.\/sidebar\/LaTeXConfig';/, "import { LaTeXSettings } from '../sidebar/LaTeXConfig';\n" + importAdditions);

// 2. Add iconSvg before useFolioBlockSystem
const iconSvgCode = `
/** Convert an icon name to an inline SVG HTML string (for DOM manipulation contexts) */
function iconSvg(name: string, size: number, color: string): string {
  try { return renderToStaticMarkup(renderIconByName(name, size, color) as React.ReactElement); }
  catch { return ''; }
}
`;
hookSrc = hookSrc.replace(/export function useFolioBlockSystem/, iconSvgCode + "\nexport function useFolioBlockSystem");

fs.writeFileSync('components/workspace/tabs/pages/folio/hooks/useFolioBlockSystem.ts', hookSrc, 'utf8');
console.log('useFolioBlockSystem.ts imports and iconSvg added successfully.');
