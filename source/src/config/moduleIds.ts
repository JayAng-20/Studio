export const MODULE_IDS = [
  'player',
  'recorder',
  'video',
  'audio',
  'subtitle',
  'gif',
  'convert',
  'tools',
  'stitch',
  'qr',
  'pdf',
  'pdfconvert',
  'doc2pdf',
  'text',
  'archive',
  'files',
  'days',
] as const
export type ModuleId = (typeof MODULE_IDS)[number]
export type ModuleGroup = 'media' | 'image' | 'pdf' | 'docs' | 'utility'

export const isModuleId = (v: unknown): v is ModuleId =>
  typeof v === 'string' && (MODULE_IDS as readonly string[]).includes(v)
