'use client';

// SQL Editor — el editor real de la app (montado por WorkspaceShell en
// 'sql-editor'), sobre el shell visual de Carbon (@carbon/react +
// @carbon/icons-react). Sustituye por completo al SqlEditorTab.tsx anterior
// (retirado 2026-08-07) — mismo Monaco, mismo tema derivado de Carbon, mismo
// endpoint de ejecución (/api/sql-editor/execute), mismo fetch de esquema
// para autocompletado, misma persistencia en localStorage. El árbol de
// catálogo (CatalogTree) habla con /api/dataspace/catalog.
//
// Lo que NO se portó, deliberadamente, por no tener nada real detrás:
// modo Cypher / conexiones externas (el selector nunca se exponía en el
// editor anterior), Save-a-snippets (era un `// TODO` sin implementar),
// Share, historial de queries. Sus botones se conservan visualmente (a
// pedido explícito) pero no hacen nada — ver el toolbar más abajo.
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import Editor, { type Monaco, type OnMount } from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import { useUser } from '@clerk/nextjs';
import {
  Dropdown,
  Button,
  IconButton,
  Search,
  Tabs,
  TabList,
  Tab,
  OverflowMenu,
  OverflowMenuItem,
  DataTable,
  Table,
  TableContainer,
  TableToolbar,
  TableToolbarContent,
  TableToolbarSearch,
  TableHead,
  TableRow,
  TableHeader,
  TableBody,
  TableCell,
  SkeletonText,
} from '@carbon/react';
import {
  Home,
  Add,
  Query as QueryIcon,
  Play,
  ChevronDown,
  AiGenerate,
  Save,
  Share as ShareIcon,
  Restart,
  Renew,
  Copy,
  Checkmark,
  Table as TableIcon,
  Column,
  Document,
} from '@carbon/icons-react';
// ⭐ El léxico NO se escribe aquí: se DERIVA de las gramáticas que la puerta ejecuta.
// Es el séptimo sitio de la lista de verbos, y el único que el usuario ve. Importarlo en
// vez de copiarlo es lo que evita que el próximo verbo llegue a la puerta y no al
// resaltado.
//
// ⚠️ Y apunta a `sql-lexico`, que UNE todas las gramáticas — no a una concreta: con la
// segunda (conexiones) la salida fácil habría sido importar de dos sitios, y de tres con
// la siguiente. Módulo puro: los `import type` que arrastra se borran al compilar.
import { FORMAS_DE_LA_PUERTA, LEXICO_DE_LA_PUERTA } from '@/lib/governance/sql-lexico';
import { useDarkMode } from '@/context/DarkModeContext';
import { WorkspaceContext } from '@/components/workspace/WorkspaceShell';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import CatalogTree from './CatalogTree';
import styles from './CarbonSqlEditor.module.css';

// ============================================================================
// TEMA DE MONACO — derivado de la paleta de Carbon (IBM), portado verbatim.
// Monaco no lee custom properties CSS, así que estos valores están escritos
// en hex; si el tema de Carbon cambia, este es el bloque que resincronizar.
// ============================================================================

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

function defineThemes(monaco: Monaco) {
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

// ============================================================================
// ESQUEMA PARA AUTOCOMPLETADO — portado verbatim de SqlEditorTab.
// ============================================================================

interface SchemaItem {
  name: string;
  columns: Array<{ name: string; type: string }>;
  meta?: Record<string, any>;
}
interface SchemaGroup {
  id: string;
  label: string;
  items: SchemaItem[];
}

// ⭐ C1 (2026-08-11) · el lenguaje del editor era `pgsql` mientras el motor es Spark
// SQL con ANSI. No es cosmético: el resaltado de Postgres pinta `"col"` como
// IDENTIFICADOR, y en Spark (`doubleQuotedIdentifiers=false`) es un LITERAL DE CADENA
// —`SELECT "a"` devuelve la cadena `a`, medido—. O sea que la superficie invitaba
// justo al error D2. Carbon SQL declara el **backtick** como su identificador.
//
// ⚠️ Se pasa a `sql` (el genérico de Monaco), que es estrictamente más cercano que
// `pgsql`: deja de ofrecer funciones de Postgres que aquí no existen. **No modela la
// semántica de la comilla doble de Spark** — ningún lenguaje de serie lo hace; eso
// pide una definición Monarch propia de Spark SQL, que va con C4 (la superficie
// publicada). Se anota en vez de fingir que queda cerrado.
const CARBON_SQL_MONACO_LANGUAGE = 'sql';

/**
 * El dialecto PROPIO: el `sql` de serie más los verbos de gobernanza. Ver
 * `promoverADialectoDeCarbon`.
 */
const CARBON_SQL_DIALECTO = 'carbon-sql';

/**
 * ⭐⭐ EL RESALTADO CONOCE LOS VERBOS DE GOBERNANZA — el séptimo sitio, cerrado.
 *
 * Medido: el `sql` de Monaco 0.55.1 trae `GRANT`, `REVOKE`, `USAGE` y `CATALOG`, pero
 * **no** `ROLE`, `ROLES`, `GRANTS`, `SHOW` ni `MODIFY`. De ahí el síntoma exacto del
 * 08-15: `SHOW ROLES` sin color, y `CREATE ROLE` con sólo `CREATE` pintado.
 *
 * ── ⛔⛔ POR QUÉ NO SE EXTIENDE EL `sql` DE SERIE, QUE ERA LO OBVIO ───────────
 *
 * Se intentó, y **pasaba todos los tests sin funcionar en pantalla**. Los lenguajes de
 * serie se cargan PEREZOSAMENTE, y el cargador registra su propio tokenizer al resolver:
 * llame uno donde llame —`beforeMount` o `onMount`—, Monaco pisa después lo que se le
 * puso antes. Medido en el navegador con `monaco.editor.tokenize`: tras extender `sql`,
 * `ROLE` seguía saliendo `identifier.sql`.
 *
 * ⇒ Se registra un lenguaje **propio**, que nadie más va a pisar porque nadie más lo
 * conoce. Hereda la definición del `sql` de serie —incluido su `tokenPostfix: '.sql'`,
 * así que los scopes no cambian y el tema de Carbon sigue valiendo sin tocarlo.
 *
 * ⭐ Y la degradación es la buena: el modelo nace en `sql` y sólo se PROMUEVE cuando el
 * dialecto está listo de verdad. Si `loader` —que no es API pública— desaparece, el peor
 * caso es exactamente el editor de hoy, no un editor sin colorear.
 *
 * ⚠️ Esto NO es el Monarch propio de Spark SQL que pide C4 (la comilla doble sigue sin
 * modelarse, ver la nota de C1 arriba). Es su primer trozo, y deja el sitio hecho.
 */
function registrarDialectoDeCarbon(monaco: Monaco): void {
  // Síncrono y aparte del resto: los proveedores (autocompletado) se cuelgan del id, y
  // el id tiene que existir antes de que nadie se cuelgue de él.
  if (!monaco.languages.getLanguages().some((l: { id: string }) => l.id === CARBON_SQL_DIALECTO)) {
    monaco.languages.register({ id: CARBON_SQL_DIALECTO });
  }
}

async function promoverADialectoDeCarbon(
  monaco: Monaco,
  editor: MonacoEditor.IStandaloneCodeEditor,
): Promise<void> {
  try {
    const def = (monaco.languages.getLanguages() as any[]).find((l) => l.id === CARBON_SQL_MONACO_LANGUAGE);
    if (typeof def?.loader !== 'function') return;
    const { language, conf } = (await def.loader()) ?? {};
    if (!Array.isArray(language?.keywords)) return;

    // El monarch de `sql` declara `ignoreCase: true`, así que basta con las mayúsculas.
    const faltan = LEXICO_DE_LA_PUERTA.filter((k) => !language.keywords.includes(k));

    if (conf) monaco.languages.setLanguageConfiguration(CARBON_SQL_DIALECTO, conf as any);
    monaco.languages.setMonarchTokensProvider(CARBON_SQL_DIALECTO, {
      ...language,
      keywords: [...language.keywords, ...faltan],
    });

    const model = editor.getModel();
    if (model) monaco.editor.setModelLanguage(model, CARBON_SQL_DIALECTO);
  } catch {
    // Ver arriba: el modelo se queda en `sql` y el editor es el de siempre.
  }
}

function registerCompletionProvider(monaco: Monaco, catalogRef: React.MutableRefObject<SchemaGroup[]>) {
  // ⚠️ En los DOS lenguajes: el modelo nace en `sql` y se promueve a `carbon-sql` cuando
  // el dialecto está listo. Colgarlo de uno solo dejaría el autocompletado muerto en la
  // mitad de los casos, y en la mitad silenciosa.
  const registrados = [CARBON_SQL_MONACO_LANGUAGE, CARBON_SQL_DIALECTO].map((id) =>
    monaco.languages.registerCompletionItemProvider(id, {
    triggerCharacters: ['.', '`', ' '],
    provideCompletionItems: (model: MonacoEditor.ITextModel, position: { lineNumber: number; column: number }) => {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const suggestions: any[] = [];
      for (const group of catalogRef.current) {
        for (const item of group.items) {
          suggestions.push({
            label: item.name,
            kind: monaco.languages.CompletionItemKind.Struct,
            insertText: `"${item.name}"`,
            detail: `${group.label} · ${item.meta?.rowCount?.toLocaleString?.() || '?'} rows`,
            documentation: item.columns.map((c) => `${c.name}: ${c.type}`).join('\n'),
            range,
          });
          for (const col of item.columns) {
            suggestions.push({
              label: col.name,
              kind: monaco.languages.CompletionItemKind.Field,
              insertText: `"${col.name}"`,
              detail: `${col.type} · ${item.name}`,
              range,
            });
          }
        }
      }
      // ⚠️ Esta lista se escribió cuando el editor era de SOLO LECTURA, y se quedó
      // así: por eso escribir `UPD…` no ofrecía nada. Es el mismo patrón que ha
      // aparecido en todo el camino de escritura — el editor cambió de capacidad y
      // quedaron piezas que describían el mundo anterior.
      const sqlKeywords = [
        'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'BETWEEN', 'LIKE', 'IS', 'NULL',
        'ORDER BY', 'GROUP BY', 'HAVING', 'LIMIT', 'OFFSET', 'JOIN', 'LEFT JOIN', 'RIGHT JOIN',
        'INNER JOIN', 'CROSS JOIN', 'ON', 'AS', 'DISTINCT', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX',
        'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'CAST', 'COALESCE', 'NULLIF', 'EXISTS',
        'UNION', 'UNION ALL', 'INTERSECT', 'EXCEPT', 'WITH', 'ASC', 'DESC',
        // ── ESCRITURA (W2-W4) — y SÓLO lo que la puerta admite de verdad ─────────
        //
        // ⭐ La lista es una PROMESA: sugerir un verbo que la puerta rechaza invita a
        // escribir algo que va a fallar. Por eso NO están `INSERT` (su fuente no se
        // resuelve en el write-path), `CREATE OR REPLACE` (es un replace destructivo,
        // decisión aparte) ni `DROP TABLE` (el editor no tiene `TABLE_DROP`, a
        // propósito). Lo que se ofrece es exactamente lo que funciona.
        'UPDATE', 'SET', 'DELETE FROM', 'MERGE INTO', 'USING', 'WHEN MATCHED', 'WHEN NOT MATCHED',
        'CREATE TABLE', 'CREATE VIEW', 'DROP VIEW', 'ALTER TABLE', 'RENAME TO',
      ];
      // ── LO QUE CONTESTA LA PUERTA — importado, no escrito ────────────────────
      // La misma promesa que la lista de arriba, pero sin poder envejecer: sale de las
      // gramáticas que la puerta admite hoy (gobernanza + conexiones). Se deduplica
      // porque `SELECT` y `CREATE` son a la vez verbos de datos y de esas gramáticas.
      for (const kw of [...new Set([...sqlKeywords, ...FORMAS_DE_LA_PUERTA])]) {
        suggestions.push({ label: kw, kind: monaco.languages.CompletionItemKind.Keyword, insertText: kw, range });
      }
      return { suggestions };
    },
  }));
  return { dispose: () => registrados.forEach((d) => d.dispose()) };
}

// ============================================================================
// RESULTADOS — helpers portados verbatim.
// ============================================================================

interface QueryResult {
  columns: string[];
  rows: Record<string, any>[];
  rowCount: number;
  executionTimeMs: number;
  error?: string;
  message?: string;
}

function inferColumnType(rows: Record<string, any>[], col: string): string {
  for (const row of rows) {
    const v = row[col];
    if (v === null || v === undefined) continue;
    if (typeof v === 'boolean') return 'boolean';
    if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'decimal';
    if (typeof v === 'object') return 'json';
    if (typeof v === 'string') {
      if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v)) return 'timestamp';
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'date';
      if (/^-?\d+$/.test(v)) return 'integer';
      if (/^-?\d+\.\d+$/.test(v)) return 'decimal';
    }
    return 'string';
  }
  return 'string';
}

function renderResultCell(val: any) {
  if (val === null || val === undefined) return <span className={styles.cellNull}>NULL</span>;
  if (typeof val === 'boolean') return <span className={styles.cellBool}>{val ? 'true' : 'false'}</span>;
  if (typeof val === 'number') return <span className={styles.cellNumber}>{val}</span>;
  if (typeof val === 'object') return <span className={styles.cellJson}>{JSON.stringify(val)}</span>;
  return <>{String(val)}</>;
}

// ============================================================================
// PESTAÑAS DE QUERY — cliente-only (no hay backend de queries guardadas; el
// original tampoco lo tiene, sólo persiste UN buffer en localStorage). Cada
// pestaña es un buffer independiente; la activa es la que se persiste, la
// que autocompleta y la que ejecuta ⌘+Enter.
// ============================================================================

type QueryTabState = { id: string; title: string; content: string };

const QUERY_STORAGE_KEY = 'sql-editor:query';

// Anchos variados para las celdas fantasma del "Executing…" — una grilla de
// bloques de un único ancho lee como una barra de carga, no como una tabla
// llenándose. Es el mismo loader de hueso nativo de Carbon (SkeletonText)
// que ya usa CatalogTree, aplicado aquí a la zona de resultados.
const SKELETON_CELL_WIDTHS = [82, 64, 90, 48, 70];

let tabSeq = 1;
function makeTab(content = ''): QueryTabState {
  tabSeq += 1;
  return { id: `query-${tabSeq}`, title: 'Untitled query', content };
}

// Pill de base de datos (sidebar + toolbar) y el resto de chrome de abajo
// (Save/Share/SQL AI/History) son visuales — no hay selector de conexión ni
// snippets guardados en el editor real; se conservan tal cual porque el
// usuario pidió explícitamente dejar el componente igual a como se entregó.
type DbItem = { id: string; text: string };
const DATABASES: DbItem[] = [
  { id: 'default', text: 'default' },
  { id: 'analytics', text: 'analytics' },
  { id: 'staging', text: 'staging' },
  { id: 'raw', text: 'raw' },
];

type CarbonSqlEditorProps = {
  /** Se dispara una vez al montar — para que quien lo integre (WorkspaceShell) pueda registrar el "recent" real. Opcional: el componente funciona standalone sin esto (ver /dev-sql-editor-carbon-preview). */
  onMountTrackRecent?: () => void;
  /**
   * ⭐ El SQL con el que ABRIR la pestaña, si quien navega trae uno (hoy: pulsar una
   * tabla de una conexión en el Catalog Explorer).
   *
   * ⚠️ Sólo se usa al MONTAR, y gana al borrador de `localStorage`: si el usuario ha
   * llegado aquí pulsando una tabla concreta, quiere ver ESA consulta — restaurarle el
   * borrador encima sería ignorar lo que acaba de pedir. El borrador no se pierde: se
   * vuelve a guardar en cuanto escriba.
   */
  initialQuery?: string;
};

export default function CarbonSqlEditor({ onMountTrackRecent, initialQuery }: CarbonSqlEditorProps) {
  const { darkMode } = useDarkMode();
  const { user } = useUser();
  const userId = user?.id || '';

  // Navegación a la sección Query History (components/workspace-carbon/queryhistory) —
  // plain useContext (no el useWorkspace() que lanza), igual que FilesTab.tsx: este
  // componente también se monta standalone en /dev-sql-editor-carbon-preview, fuera
  // de WorkspaceShell, y ahí debe degradar a no-op en vez de reventar.
  const workspaceCtx = useContext(WorkspaceContext);
  const openQueryHistory = useCallback(() => {
    workspaceCtx?.navigateTo({ id: 'query-history', type: 'query-history', label: 'Query History' });
  }, [workspaceCtx]);

  useEffect(() => {
    onMountTrackRecent?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Monaco refs ──
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const completionDisposableRef = useRef<any>(null);
  const catalogRef = useRef<SchemaGroup[]>([]);
  const executeQueryRef = useRef<() => void>(() => {});

  // ── Query tabs ──
  const initialContent = (() => {
    if (initialQuery) return initialQuery;
    if (typeof window === 'undefined') return '';
    try { return localStorage.getItem(QUERY_STORAGE_KEY) || ''; } catch { return ''; }
  })();
  const [tabs, setTabs] = useState<QueryTabState[]>([{ id: 'query-1', title: 'Untitled query', content: initialContent }]);
  const [activeTabId, setActiveTabId] = useState('query-1');
  const activeIndex = Math.max(0, tabs.findIndex((t) => t.id === activeTabId));
  const activeTab = tabs[activeIndex];
  const query = activeTab.content;

  const updateActiveTab = useCallback((patch: Partial<QueryTabState>) => {
    setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? { ...t, ...patch } : t)));
  }, [activeTab.id]);

  const handleAddTab = () => {
    const next = makeTab();
    setTabs((prev) => [...prev, next]);
    setActiveTabId(next.id);
    setDirty(true);
  };
  const handleCloseTab = (index: number) => {
    setTabs((prev) => {
      if (prev.length === 1) return prev;
      const closedId = prev[index].id;
      const next = prev.filter((_, i) => i !== index);
      if (closedId === activeTabId) setActiveTabId(next[Math.max(0, index - 1)].id);
      return next;
    });
  };

  const handleContentChange = (value: string | undefined) => {
    const v = value || '';
    updateActiveTab({ content: v });
    setDirty(true);
    // Sólo la pestaña activa persiste — igual que el original, un único buffer.
    try { localStorage.setItem(QUERY_STORAGE_KEY, v); } catch { /* storage lleno / bloqueado */ }
  };

  // ── Base de datos (sidebar + toolbar), sección del sidebar, y el
  // indicador de "sin guardar" — visuales, ver nota junto a DATABASES. ──
  const [database, setDatabase] = useState(DATABASES[0].id);
  const [sidebarSection, setSidebarSection] = useState(0); // 0 = Tables, 1 = Queries
  const [dirty, setDirty] = useState(true);
  const [justSaved, setJustSaved] = useState(false);
  const selectedDb = useMemo(() => DATABASES.find((d) => d.id === database) ?? DATABASES[0], [database]);
  const dbItemToString = (item: DbItem | null) => (item ? item.text : '');
  const handleSave = () => {
    setDirty(false);
    setJustSaved(true);
    window.setTimeout(() => setJustSaved(false), 1600);
  };

  // ── Estado de ejecución / resultados ──
  // El orden y el filtro los lleva el propio DataTable (ver más abajo,
  // `sortRow`/`filterRows`) — aquí sólo lo que Carbon no gestiona: qué
  // columnas están ocultas y el pulso de "copiado".
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [resultTab, setResultTab] = useState<0 | 1>(0); // 0 = data, 1 = schema
  const [hiddenCols, setHiddenCols] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');

  // ── Resize del panel del editor ──
  const [editorHeight, setEditorHeight] = useState<number | null>(null);
  const resizeRef = useRef<{ startY: number; startH: number } | null>(null);

  useEffect(() => {
    const handleMove = (e: globalThis.MouseEvent) => {
      if (!resizeRef.current) return;
      setEditorHeight(Math.max(120, resizeRef.current.startH + (e.clientY - resizeRef.current.startY)));
    };
    const handleUp = () => { resizeRef.current = null; };
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
    return () => { document.removeEventListener('mousemove', handleMove); document.removeEventListener('mouseup', handleUp); };
  }, []);
  const handleResizeStart = (e: ReactMouseEvent) => {
    const el = (e.currentTarget as HTMLElement).previousElementSibling as HTMLElement;
    if (el) resizeRef.current = { startY: e.clientY, startH: el.offsetHeight };
  };

  // ── Tema de Monaco al cambiar claro/oscuro ──
  useEffect(() => {
    if (monacoRef.current) monacoRef.current.editor.setTheme(darkMode ? 'carbon-dark' : 'carbon-light');
  }, [darkMode]);

  const handleEditorMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    defineThemes(monaco);
    monaco.editor.setTheme(darkMode ? 'carbon-dark' : 'carbon-light');
    registrarDialectoDeCarbon(monaco);
    completionDisposableRef.current = registerCompletionProvider(monaco, catalogRef);
    void promoverADialectoDeCarbon(monaco, editor);

    editor.addAction({
      id: 'run-query',
      label: 'Run Query',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
      contextMenuGroupId: 'operation',
      contextMenuOrder: 0,
      run: () => executeQueryRef.current(),
    });

    const model = editor.getModel();
    if (model) monaco.editor.setModelMarkers(model, 'sql-error', []);
    editor.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Esquema para autocompletado (datasets + object types) ──
  const fetchSchema = useCallback(async () => {
    try {
      const dsResp = await fetch('/api/datasets?limit=200');
      const dsData = dsResp.ok ? await dsResp.json() : { datasets: [] };
      const datasetItems: SchemaItem[] = (dsData.datasets || []).map((ds: any) => ({
        name: ds.display_name || ds.name,
        columns: (ds.schema || []).map((col: any) => ({ name: col.name, type: col.type })),
        meta: { id: ds.id, rowCount: ds.row_count, service: ds.service },
      }));

      const otResp = await fetch('/api/model?action=list');
      const otData = otResp.ok ? await otResp.json() : { objectTypes: [] };
      const objectItems: SchemaItem[] = (otData.objectTypes || []).map((ot: any) => ({
        name: ot.name || ot.display_name,
        columns: [],
        meta: { id: ot.id, objectCount: ot.object_count },
      }));

      catalogRef.current = [
        { id: 'datasets', label: 'Datasets', items: datasetItems },
        { id: 'objects', label: 'Object Types', items: objectItems },
      ];
    } catch (err) {
      console.error('[CarbonSqlEditor] Schema fetch error:', err);
    }
  }, []);
  useEffect(() => { if (userId) fetchSchema(); }, [fetchSchema, userId]);

  // ── Ejecutar query ──
  const setErrorMarkers = (errorMsg: string) => {
    if (!editorRef.current || !monacoRef.current) return;
    const model = editorRef.current.getModel();
    if (!model) return;
    const lineMatch = errorMsg.match(/line (\d+)/i);
    const line = lineMatch ? parseInt(lineMatch[1], 10) : 1;
    monacoRef.current.editor.setModelMarkers(model, 'sql-error', [{
      severity: monacoRef.current.MarkerSeverity.Error,
      message: errorMsg,
      startLineNumber: line,
      startColumn: 1,
      endLineNumber: line,
      endColumn: model.getLineMaxColumn(line),
    }]);
  };

  /** W3·d — la clave de idempotencia del intento en curso, y el SQL al que pertenece. */
  const claveIdemRef = useRef<{ sql: string; clave: string } | null>(null);

  const executeQuery = useCallback(async () => {
    if (!query.trim() || isRunning) return;
    setIsRunning(true);
    setResult(null);
    setResultTab(0);
    setHiddenCols(new Set());

    if (editorRef.current && monacoRef.current) {
      const model = editorRef.current.getModel();
      if (model) monacoRef.current.editor.setModelMarkers(model, 'sql-error', []);
    }

    const start = Date.now();
    try {
      // ⭐⭐ W3·d · LA CLAVE DE IDEMPOTENCIA SOBREVIVE AL REINTENTO.
      //
      // El servidor sólo la usa para ESCRITURAS, y el caso que cubre es concreto: el
      // puente corta a los 45 s y devuelve «la query no terminó dentro del tiempo de
      // espera», pero **la sentencia puede haber terminado después**. Si el usuario
      // reintenta, escribe dos veces.
      //
      // ⚠️⚠️ Por eso NO vale acuñar una clave nueva en cada ejecución — eso es lo
      // primero que se escribió aquí y **no deduplica nada**: dos intentos con dos
      // claves son dos operaciones distintas para el servidor. La clave tiene que ser
      // la MISMA mientras se trate del mismo intento del usuario.
      //
      // ⇒ Se acuña una por SQL y **se conserva mientras el intento no haya
      // triunfado**: un reintento del mismo texto reusa la clave (y el servidor
      // responde `replayed` sin volver a escribir); cambiar el SQL acuña otra (dos
      // sentencias distintas son dos operaciones, y reusar la clave daría 409).
      //
      // Se limpia al terminar con éxito: la siguiente ejecución del mismo SQL es una
      // operación NUEVA que el usuario pide a sabiendas, no un reintento.
      const sqlActual = query.trim();
      if (claveIdemRef.current?.sql !== sqlActual) {
        claveIdemRef.current = { sql: sqlActual, clave: crypto.randomUUID() };
      }
      const resp = await fetch('/api/sql-editor/execute', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': claveIdemRef.current.clave,
        },
        body: JSON.stringify({ userId, query: sqlActual, mode: 'internal' }),
      });
      const data = await resp.json();
      const execTime = Date.now() - start;

      if (!resp.ok || !data.success) {
        setErrorMarkers(data.error || 'Query failed');
        setResult({ columns: [], rows: [], rowCount: 0, executionTimeMs: execTime, error: data.error });
        return;
      }

      // ⭐ W3·d · el intento TRIUNFÓ ⇒ se suelta la clave. Volver a pulsar «ejecutar»
      // sobre el mismo SQL es una operación NUEVA que el usuario pide a sabiendas, no
      // un reintento — y tiene que escribir. Conservarla aquí convertiría el editor en
      // una superficie donde la segunda ejecución de un `DELETE` no hace nada.
      claveIdemRef.current = null;

      const rows = data.data || [];
      const cols = rows.length > 0 ? Object.keys(rows[0]) : [];
      setResult({
        columns: cols, rows, rowCount: data.totalRows || rows.length, executionTimeMs: execTime,
        message: rows.length === 0 ? 'OK — 0 rows returned.' : undefined,
      });

      if (data.ddl) {
        try { window.dispatchEvent(new CustomEvent('warehouse:changed')); } catch { /* SSR */ }
      }
    } catch (err: any) {
      setResult({ columns: [], rows: [], rowCount: 0, executionTimeMs: Date.now() - start, error: err.message });
    } finally {
      setIsRunning(false);
    }
  }, [query, userId, isRunning]);

  useEffect(() => { executeQueryRef.current = executeQuery; }, [executeQuery]);

  // ── Insertar en el editor (doble clic en el catálogo) ──
  const insertAtCursor = (text: string) => {
    if (!editorRef.current) return;
    const editor = editorRef.current;
    const selection = editor.getSelection();
    if (selection) editor.executeEdits('insert', [{ range: selection, text, forceMoveMarkers: true }]);
    editor.focus();
  };

  // ── Resultados → DataTable ──
  // El orden y el filtro los resuelve DataTable con estos dos hooks (mismo
  // criterio que tenía la versión a mano: numérico si ambas celdas son
  // number, si no localeCompare; nulls siempre al final; substring
  // case-insensitive sobre todas las celdas de la fila, no sólo la columna
  // ordenada). Las columnas ocultas se resuelven ANTES de llegar a
  // DataTable — un header que no está en `headers` no genera celda.
  const toggleCol = (col: string) => setHiddenCols((prev) => {
    const next = new Set(prev);
    if (next.has(col)) next.delete(col); else next.add(col);
    return next;
  });

  const dataTableHeaders = useMemo(
    () => (result?.columns ?? [])
      .filter((c) => !hiddenCols.has(c))
      .map((c) => ({ key: c, header: c, isSortable: true })),
    [result, hiddenCols],
  );

  const dataTableRows = useMemo(
    () => (result?.rows ?? []).map((r, i) => ({ id: String(i), ...r })),
    [result],
  );

  const sortRowCompare = useCallback((cellA: any, cellB: any, { sortDirection }: { sortDirection: string }) => {
    if (cellA == null && cellB == null) return 0;
    if (cellA == null) return 1;
    if (cellB == null) return -1;
    if (typeof cellA === 'number' && typeof cellB === 'number') {
      return sortDirection === 'DESC' ? cellB - cellA : cellA - cellB;
    }
    const cmp = String(cellA).localeCompare(String(cellB));
    return sortDirection === 'DESC' ? -cmp : cmp;
  }, []);

  const filterTableRows = useCallback(
    ({ rowIds, headers, cellsById, inputValue, getCellId }: {
      rowIds: string[]; headers: { key: string }[]; cellsById: Record<string, { value: any }>;
      inputValue: string; getCellId: (rowId: string, key: string) => string;
    }) => {
      const q = inputValue.trim().toLowerCase();
      if (!q) return rowIds;
      return rowIds.filter((rowId) =>
        headers.some((h) => {
          const v = cellsById[getCellId(rowId, h.key)]?.value;
          return v != null && String(v).toLowerCase().includes(q);
        }),
      );
    },
    [],
  );

  // Copia el resultado como JSON — un array de objetos `{columna: valor}`, no TSV.
  //
  // ⭐ Y no es sólo un cambio de separador: el TSV aplanaba con `String(v)`, así que
  // un struct o un array de Spark se copiaba como `[object Object]`. JSON los conserva.
  //
  // ⚠️ `bigint` NO es serializable por `JSON.stringify` — lanza `TypeError`. Sin el
  // replacer, la excepción caería en el `catch` de abajo y **la copia fallaría en
  // silencio**: ni portapapeles ni aviso. Se emite como cadena, que además es la única
  // forma de no perder los 64 bits (el defecto abierto del BIGINT en el transporte).
  const copyOutput = useCallback(async (visibleRows: { cells: { value: any }[] }[], visibleHeaders: { key: string }[]) => {
    if (visibleRows.length === 0) return;
    const objetos = visibleRows.map((r) =>
      Object.fromEntries(visibleHeaders.map((h, i) => [h.key, r.cells[i]?.value ?? null])),
    );
    try {
      const texto = JSON.stringify(objetos, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
      await navigator.clipboard.writeText(texto);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard bloqueado */ }
  }, []);

  const hasQuery = query.trim().length > 0;

  return (
    <div className={styles.root}>
      {/* ── Sidebar: catálogo real del Warehouse ─────────────────────── */}
      <aside className={styles.sidebar}>
        <div className={styles.sidebarTopBar}>
          <Dropdown
            id="carbon-sql-editor-db"
            size="sm"
            titleText="Database"
            hideLabel
            label={selectedDb.text}
            items={DATABASES}
            itemToString={dbItemToString}
            selectedItem={selectedDb}
            onChange={({ selectedItem }) => selectedItem && setDatabase(selectedItem.id)}
            className={styles.dbDropdown}
          />
          <OverflowMenu size="sm" aria-label="Más opciones de la base de datos" flipped>
            <OverflowMenuItem itemText="Refresh catalog" />
            <OverflowMenuItem itemText="Copy connection string" />
            <OverflowMenuItem itemText="Disconnect" hasDivider isDelete />
          </OverflowMenu>
        </div>

        <Tabs
          selectedIndex={sidebarSection}
          onChange={({ selectedIndex }) => {
            // "Queries" ya no es un stub local — navega a la sección real
            // (components/workspace-carbon/queryhistory). No hay nada que
            // mostrar aquí: se sale del editor, así que `sidebarSection`
            // nunca llega a valer 1.
            if (selectedIndex === 1) { openQueryHistory(); return; }
            setSidebarSection(selectedIndex);
          }}
        >
          <TabList aria-label="Secciones del panel lateral" className={styles.sidebarTabs}>
            <Tab>Tables</Tab>
            <Tab>Queries</Tab>
          </TabList>
        </Tabs>

        <div className={styles.sidebarBody}>
          <Button kind="primary" size="md" renderIcon={Add} className={styles.newTableBtn}>
            New table
          </Button>

          <Search
            size="sm"
            labelText="Search resources"
            placeholder="Search resources"
            value={catalogSearch}
            onChange={(e) => setCatalogSearch(e.target.value)}
            className={styles.search}
          />

          <CatalogTree
            searchTerm={catalogSearch}
            onPickObject={(fqn) => { insertAtCursor(`"${fqn}"`); setDirty(true); }}
          />
        </div>
      </aside>

      {/* ── Panel principal: pestañas de query + editor + resultados ──── */}
      <section className={styles.main}>
        <div className={styles.tabBar}>
          <IconButton kind="ghost" size="sm" label="Home">
            <Home size={16} />
          </IconButton>

          <Tabs
            selectedIndex={activeIndex}
            onChange={({ selectedIndex }) => setActiveTabId(tabs[selectedIndex].id)}
            dismissable
            onTabCloseRequest={handleCloseTab}
          >
            <TabList aria-label="Open queries" contained className={styles.queryTabs}>
              {tabs.map((t) => (
                <Tab key={t.id} renderIcon={Document}>
                  {t.title}
                </Tab>
              ))}
            </TabList>
          </Tabs>

          <IconButton kind="ghost" size="sm" label="New query" onClick={handleAddTab}>
            <Add size={16} />
          </IconButton>

          <div className={styles.tabBarSpacer} />

          <Button kind="ghost" size="sm" renderIcon={QueryIcon} onClick={openQueryHistory}>
            Queries
          </Button>
        </div>

        <div className={styles.editorHeader}>
          <input
            className={styles.titleInput}
            value={activeTab.title}
            onChange={(e) => updateActiveTab({ title: e.target.value })}
            onBlur={(e) => { if (!e.target.value.trim()) updateActiveTab({ title: 'Untitled query' }); }}
            aria-label="Query title"
          />
          <div className={styles.toolbar}>
            <Dropdown
              id="carbon-sql-editor-db-toolbar"
              size="sm"
              type="inline"
              titleText="Database"
              hideLabel
              label={selectedDb.text}
              items={DATABASES}
              itemToString={dbItemToString}
              selectedItem={selectedDb}
              onChange={({ selectedItem }) => selectedItem && setDatabase(selectedItem.id)}
              className={styles.dbDropdownToolbar}
            />

            <div className={styles.splitButton}>
              <Button kind="secondary" size="sm" renderIcon={Play} disabled={!hasQuery || isRunning} onClick={executeQuery}>
                {isRunning ? 'Running…' : 'Run'}
              </Button>
              <OverflowMenu
                size="sm"
                renderIcon={ChevronDown}
                aria-label="Run options"
                iconDescription="Run options"
                disabled={!hasQuery}
                className={styles.splitButtonMenu}
              >
                <OverflowMenuItem itemText="Run selection" />
                <OverflowMenuItem itemText="Run to cursor" />
                <OverflowMenuItem itemText="Explain plan" />
              </OverflowMenu>
            </div>

            <div className={styles.splitButton}>
              <Button kind="tertiary" size="sm" renderIcon={AiGenerate}>
                SQL AI
              </Button>
              <OverflowMenu
                size="sm"
                renderIcon={ChevronDown}
                aria-label="SQL AI options"
                iconDescription="SQL AI options"
                className={styles.splitButtonMenu}
              >
                <OverflowMenuItem itemText="Generate from prompt" />
                <OverflowMenuItem itemText="Explain this query" />
                <OverflowMenuItem itemText="Optimize query" />
              </OverflowMenu>
            </div>

            <Button
              kind="primary"
              size="sm"
              renderIcon={justSaved ? Checkmark : Save}
              onClick={handleSave}
              disabled={!dirty && !justSaved}
              className={`${styles.saveBtn} ${dirty ? styles.saveBtnDirty : ''}`}
            >
              {justSaved ? 'Saved' : 'Save'}
            </Button>

            <Button kind="ghost" size="sm" renderIcon={ShareIcon} disabled={dirty}>
              Share
            </Button>

            <IconButton kind="ghost" size="sm" label="Query history" onClick={openQueryHistory}>
              <Restart size={16} />
            </IconButton>
          </div>
        </div>

        <div className={styles.editorPanel} style={editorHeight ? { flex: 'none', height: editorHeight } : undefined}>
          <Editor
            theme={darkMode ? 'carbon-dark' : 'carbon-light'}
            defaultLanguage={CARBON_SQL_MONACO_LANGUAGE}
            value={query}
            onChange={handleContentChange}
            onMount={handleEditorMount}
            beforeMount={(monaco) => defineThemes(monaco)}
            loading={<div className={styles.editorLoading}>Loading editor…</div>}
            options={{
              tabSize: 2,
              fontSize: 14,
              fontFamily: "var(--font-ibm-plex-mono), 'IBM Plex Mono', monospace",
              lineHeight: 20,
              minimap: { enabled: false },
              wordWrap: 'on',
              lineDecorationsWidth: 0,
              padding: { top: 8 },
              scrollBeyondLastLine: false,
              automaticLayout: true,
              suggest: { showKeywords: true, showSnippets: true, showFunctions: true, showFields: true, showStructs: true },
              quickSuggestions: { other: true, comments: false, strings: false },
            }}
          />
        </div>

        <div className={styles.resizeHandle} onMouseDown={handleResizeStart} />

        <div className={styles.resultsPanel} style={editorHeight ? { flex: 1 } : { height: '40%' }}>
          {!result && !isRunning && (
            <div className={styles.resultsEmpty}>
              <div className={styles.resultsEmptyTitle}>Write a SQL query</div>
              <div className={styles.resultsEmptyDesc}>Query your Warehouse by table name. Press ⌘+Enter to run.</div>
            </div>
          )}
          {isRunning && !result && (
            <div className={styles.resultsSkeleton}>
              <div className={styles.resultsSkeletonToolbar}>
                <SkeletonText className={styles.resultsSkeletonPill} width="140px" />
                <div className={styles.resultsSkeletonSpacer} />
                <SkeletonText className={styles.resultsSkeletonPill} width="200px" />
              </div>
              <div className={styles.resultsSkeletonHeadRow}>
                {[...Array(5)].map((_, i) => (
                  <SkeletonText key={i} className={styles.resultsSkeletonCell} width={`${60 - i * 6}%`} />
                ))}
              </div>
              {[...Array(6)].map((_, r) => (
                <div key={r} className={styles.resultsSkeletonRow}>
                  {[...Array(5)].map((_, c) => (
                    <SkeletonText
                      key={c}
                      className={styles.resultsSkeletonCell}
                      width={`${SKELETON_CELL_WIDTHS[(r + c) % SKELETON_CELL_WIDTHS.length]}%`}
                    />
                  ))}
                </div>
              ))}
            </div>
          )}
          {result?.error && <div className={styles.resultsError}>{result.error}</div>}
          {result && !result.error && result.rows.length === 0 && result.message && (
            <div className={styles.resultsSuccess}>{result.message}</div>
          )}

          {result && !result.error && result.rows.length > 0 && (
          <div className={styles.resultsTabsWrap}>
            <Tabs selectedIndex={resultTab} onChange={({ selectedIndex }) => setResultTab(selectedIndex as 0 | 1)}>
              <TabList aria-label="Result view" className={styles.resultsTabs}>
                <Tab renderIcon={TableIcon}>Result Table</Tab>
                <Tab renderIcon={Column}>Schema</Tab>
              </TabList>

              {resultTab === 0 && (
                <DataTable
                  rows={dataTableRows}
                  headers={dataTableHeaders}
                  isSortable
                  sortRow={sortRowCompare}
                  filterRows={filterTableRows}
                  size="sm"
                  useZebraStyles
                >
                  {({ rows, headers, getHeaderProps, getRowProps, getTableProps, getToolbarProps, onInputChange }) => (
                    <TableContainer className={styles.tableContainer}>
                      <TableToolbar {...getToolbarProps()} className={styles.resultsToolbar}>
                        <TableToolbarContent>
                          <TableToolbarSearch persistent onChange={onInputChange} placeholder="Filter all rows…" />
                          <OverflowMenu size="sm" renderIcon={Column} aria-label="Toggle columns" iconDescription="Columns" flipped>
                            {(result.columns ?? []).map((col) => (
                              <OverflowMenuItem
                                key={col}
                                itemText={`${hiddenCols.has(col) ? '' : '✓ '}${col}`}
                                onClick={() => toggleCol(col)}
                              />
                            ))}
                          </OverflowMenu>
                          <IconButton kind="ghost" size="sm" label="Refresh" onClick={executeQuery} align="bottom">
                            <Renew size={16} className={isRunning ? styles.spin : undefined} />
                          </IconButton>
                          <IconButton
                            kind="ghost"
                            size="sm"
                            label={copied ? 'Copied' : 'Copy (JSON)'}
                            align="bottom"
                            onClick={() => copyOutput(rows as any, headers)}
                          >
                            {copied ? <Checkmark size={16} /> : <Copy size={16} />}
                          </IconButton>
                        </TableToolbarContent>
                      </TableToolbar>

                      <div className={styles.tableScroll}>
                        <Table {...getTableProps()} className={styles.resultsTable}>
                          <TableHead>
                            <TableRow>
                              <TableHeader className={styles.rownumHeader}>#</TableHeader>
                              {headers.map((header) => (
                                <TableHeader {...getHeaderProps({ header })} key={header.key}>
                                  <span className={styles.headerLabel}>
                                    {header.header}
                                    <TypeBadge type={inferColumnType(result.rows, header.key)} />
                                  </span>
                                </TableHeader>
                              ))}
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {rows.map((row, i) => (
                              <TableRow {...getRowProps({ row })} key={row.id}>
                                <TableCell className={styles.rownumCell}>{i + 1}</TableCell>
                                {row.cells.map((cell) => (
                                  <TableCell key={cell.id} title={cell.value != null ? String(cell.value) : ''}>
                                    {renderResultCell(cell.value)}
                                  </TableCell>
                                ))}
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>

                      <div className={styles.resultsFooter}>
                        <span>{rows.length === result.rowCount ? `${result.rowCount.toLocaleString()} rows` : `${rows.length.toLocaleString()} of ${result.rowCount.toLocaleString()} rows`}</span>
                        <span>{result.columns.length} cols</span>
                        <span>{result.executionTimeMs} ms</span>
                      </div>
                    </TableContainer>
                  )}
                </DataTable>
              )}

              {resultTab === 1 && (
                <div className={styles.schemaView}>
                  <div className={styles.schemaTitle}>Query result</div>
                  <div className={styles.schemaSubtitle}>{result.columns.length} columns · {result.rowCount.toLocaleString()} rows</div>
                  {result.columns.map((col) => (
                    <div key={col} className={styles.schemaRow}>
                      <span className={styles.schemaColName}>{col}</span>
                      <TypeBadge type={inferColumnType(result.rows, col)} compact={false} />
                    </div>
                  ))}
                </div>
              )}
            </Tabs>
          </div>
          )}
        </div>
      </section>
    </div>
  );
}
