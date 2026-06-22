// lib/media/mediaTypes.ts
// Single source of truth for media-set item types: the recognised media
// families (with their detection extensions, display formats, icon + colour)
// and the per-item preview resolver. Shared across:
//   · MediaSetConfigView (the "Configure upload…" schema selector),
//   · DataAssetView       (the data-asset view's media gallery preview),
//   · FileTypeIcon        (media-set sub-iconography, when needed).

export type PreviewKind = 'image' | 'pdf' | 'video' | 'audio' | 'text' | 'icon';

export interface MediaSchema {
  id: string;
  label: string;
  icon: string;
  /** Identity colour for the family glyph in the gallery. */
  color: string;
  /** Curated display formats — shown under the schema name and offered as
   *  additional input formats. Empty for Multimodal (no constraints). */
  formats: string[];
  /** File extensions that resolve to this schema on auto-detect. */
  exts: string[];
}

// The recognised media types. Broad on purpose — covers the file families
// large fashion, insurance, banking and healthcare orgs actually work with.
// `exts` is the detection coverage; `formats` stays a curated display set so
// the schema subtitle reads cleanly. Extensions must not overlap across
// schemas (detection takes the first match).
export const MEDIA_SCHEMAS: MediaSchema[] = [
  {
    id: 'image', label: 'Image', icon: 'media', color: '#2d72d2',
    formats: ['PNG', 'JPG', 'TIFF', 'WEBP', 'BMP', 'HEIC', 'SVG'],
    exts: ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'tiff', 'tif', 'webp', 'jp2', 'jp2k', 'nitf', 'heic', 'heif', 'svg', 'ico', 'avif'],
  },
  {
    id: 'document', label: 'Document', icon: 'document', color: '#CF3F38',
    formats: ['PDF', 'DOCX', 'DOC', 'PPTX', 'PPT', 'TXT', 'RTF', 'EML', 'MSG'],
    exts: ['pdf', 'docx', 'doc', 'pptx', 'ppt', 'txt', 'rtf', 'odt', 'odp', 'md', 'html', 'htm', 'epub', 'eml', 'msg', 'pages', 'key'],
  },
  {
    id: 'tabular', label: 'Tabular', icon: 'th', color: '#2D8659',
    formats: ['CSV', 'XLSX', 'XLS', 'TSV', 'PARQUET', 'AVRO', 'ORC'],
    exts: ['csv', 'tsv', 'xlsx', 'xls', 'xlsm', 'ods', 'numbers', 'parquet', 'avro', 'orc', 'feather', 'arrow'],
  },
  {
    id: 'structured', label: 'Structured data', icon: 'code', color: '#7c3aed',
    formats: ['JSON', 'XML', 'YAML', 'JSONL', 'TOML'],
    exts: ['json', 'jsonl', 'ndjson', 'xml', 'yaml', 'yml', 'toml', 'ini', 'proto'],
  },
  {
    id: 'audio', label: 'Audio', icon: 'music', color: '#E8A838',
    formats: ['MP3', 'WAV', 'FLAC', 'AAC', 'OGG', 'M4A'],
    exts: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'oga', 'm4a', 'wma', 'aiff', 'aif', 'opus'],
  },
  {
    id: 'video', label: 'Video', icon: 'video', color: '#C2410C',
    formats: ['MP4', 'MOV', 'AVI', 'MKV', 'WEBM'],
    exts: ['mp4', 'mov', 'avi', 'mkv', 'webm', 'wmv', 'flv', 'm4v', 'mpg', 'mpeg', '3gp', 'm2ts'],
  },
  {
    id: 'model', label: 'Model', icon: 'learning', color: '#8B5CF6',
    formats: ['PKL', 'JOBLIB', 'ONNX', 'H5', 'PT', 'SAFETENSORS', 'PMML'],
    exts: ['pkl', 'pickle', 'joblib', 'h5', 'hdf5', 'onnx', 'pt', 'pth', 'pb', 'ckpt', 'safetensors', 'pmml', 'model', 'sav', 'bin'],
  },
  {
    id: 'design', label: 'Design', icon: 'style', color: '#DB2777',
    formats: ['PSD', 'AI', 'EPS', 'INDD', 'SKETCH', 'FIG'],
    exts: ['psd', 'ai', 'eps', 'indd', 'sketch', 'fig', 'xd', 'afdesign', 'afphoto'],
  },
  {
    id: 'cad', label: 'CAD', icon: 'cube', color: '#0891B2',
    formats: ['DWG', 'DXF', 'PLT', 'STL', 'STEP', 'IGES'],
    exts: ['dwg', 'dxf', 'dgn', 'plt', 'stl', 'step', 'stp', 'iges', 'igs', '3ds', 'obj'],
  },
  {
    id: 'geospatial', label: 'Geospatial', icon: 'map', color: '#15803d',
    formats: ['GEOJSON', 'SHP', 'KML', 'KMZ', 'GPX'],
    exts: ['geojson', 'shp', 'shx', 'dbf', 'prj', 'kml', 'kmz', 'gpx', 'gml', 'gpkg'],
  },
  {
    id: 'medical', label: 'Medical', icon: 'pulse', color: '#0D9488',
    formats: ['DICOM', 'NIfTI', 'HL7', 'FHIR'],
    exts: ['dcm', 'dicom', 'nii', 'hl7', 'fhir', 'edf', 'wfdb'],
  },
  {
    id: 'archive', label: 'Archive', icon: 'compressed', color: '#78716C',
    formats: ['ZIP', 'TAR', 'GZ', '7Z', 'RAR'],
    exts: ['zip', 'tar', 'gz', 'tgz', 'bz2', '7z', 'rar', 'xz'],
  },
];

export const MULTIMODAL: MediaSchema = {
  id: 'multimodal', label: 'Multimodal', icon: 'grid-view', color: '#78909C', formats: [], exts: [],
};

const UNKNOWN: MediaSchema = {
  id: 'unknown', label: 'File', icon: 'document', color: '#78909C', formats: [], exts: [],
};

export function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

/** Resolve a media family from a file name (by extension). */
export function detectSchemaByName(name: string): MediaSchema | null {
  const ext = extOf(name);
  return MEDIA_SCHEMAS.find((s) => s.exts.includes(ext)) ?? null;
}

// Format names that map to more than one file extension — so a file uploaded as
// `photo.jpeg` still matches a media set that lists `JPG` as an input format.
const FORMAT_ALIASES: Record<string, string[]> = {
  jpg: ['jpeg'], jpeg: ['jpg'],
  tiff: ['tif'], tif: ['tiff'],
  html: ['htm'], htm: ['html'],
  yaml: ['yml'], yml: ['yaml'],
  mpeg: ['mpg'], mpg: ['mpeg'],
  aiff: ['aif'], aif: ['aiff'],
};

/** The set of file extensions a configured media set accepts, derived from its
 *  primary format + additional input formats (the formats extrapolated to the
 *  primary on upload). Empty when the set is unconstrained / multimodal. */
export function allowedExtsFor(
  primaryFormat?: string | null,
  additionalFormats?: string[] | null,
): Set<string> {
  const out = new Set<string>();
  const add = (fmt: string) => {
    const lower = (fmt || '').toLowerCase();
    if (!lower) return;
    out.add(lower);
    (FORMAT_ALIASES[lower] || []).forEach((a) => out.add(a));
  };
  if (primaryFormat) add(primaryFormat);
  (additionalFormats || []).forEach(add);
  return out;
}

// Renderable-in-browser sets, keyed by extension so a missing/wrong mime type
// still resolves correctly. Deliberately web-codec-only: formats the browser
// can't decode (TIFF, HEIC, JP2, AVI, MKV, …) resolve to the typed glyph
// instead of a broken <img>/<video> — every other format the browser CAN show
// renders its real bytes. Everything else lands on 'icon' (an elegant family
// glyph + format chip), so no item is ever left without a polished preview.
const WEB_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif']);
const WEB_VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'aac', 'ogg', 'oga', 'm4a', 'opus', 'aiff', 'aif', 'wma']);
const TEXT_EXTS = new Set(['txt', 'md', 'json', 'jsonl', 'ndjson', 'xml', 'yaml', 'yml', 'csv', 'tsv', 'html', 'htm', 'toml', 'ini', 'log', 'proto']);

const WEB_IMAGE_MIME = /^image\/(png|jpe?g|gif|webp|svg\+xml|bmp|x-icon|vnd\.microsoft\.icon|avif)$/;
const WEB_VIDEO_MIME = /^video\/(mp4|webm|quicktime|ogg)$/;

function previewKindFor(mimeType: string, ext: string): PreviewKind {
  const m = (mimeType || '').toLowerCase();
  if (WEB_IMAGE_EXTS.has(ext) || WEB_IMAGE_MIME.test(m)) return 'image';
  if (ext === 'pdf' || m === 'application/pdf') return 'pdf';
  if (WEB_VIDEO_EXTS.has(ext) || WEB_VIDEO_MIME.test(m)) return 'video';
  if (AUDIO_EXTS.has(ext) || m.startsWith('audio/')) return 'audio';
  if (TEXT_EXTS.has(ext) || m.startsWith('text/') || m === 'application/json') return 'text';
  return 'icon';
}

export interface ResolvedMedia {
  schema: MediaSchema;
  previewKind: PreviewKind;
  icon: string;
  color: string;
  label: string;
  /** Uppercased extension for a format chip, e.g. "PDF". Empty when unknown. */
  format: string;
}

/** Resolve everything the gallery needs to render one item: which family it
 *  belongs to (icon/colour/label) and how it should preview. */
export function resolveMedia({ mimeType, path }: { mimeType?: string | null; path?: string | null }): ResolvedMedia {
  const ext = extOf(path || '');
  const schema = detectSchemaByName(path || '') ?? UNKNOWN;
  return {
    schema,
    previewKind: previewKindFor(mimeType || '', ext),
    icon: schema.icon,
    color: schema.color,
    label: schema.label,
    format: ext ? ext.toUpperCase() : '',
  };
}
