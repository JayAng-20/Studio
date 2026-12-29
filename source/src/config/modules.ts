import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import type { ModuleGroup, ModuleId } from './moduleIds'
import type { TKey } from '@/i18n'
import type { FileKind } from '@/lib/files'

export type { ModuleId, ModuleGroup } from './moduleIds'
export { MODULE_IDS, isModuleId } from './moduleIds'

export interface ModuleDef {
  id: ModuleId
  group: ModuleGroup
  path: string
  /** 圖示方塊漸層（135°） */
  m1: string
  m2: string
  nameKey: TKey
  descKey: TKey
  tagKeys: TKey[]
  /** 首頁全域拖放：可開啟的檔案類型 */
  opens: FileKind[]
  load: () => Promise<{ default: ComponentType }>
  Page: LazyExoticComponent<ComponentType>
}

function def(d: Omit<ModuleDef, 'Page' | 'nameKey' | 'descKey' | 'tagKeys'>): ModuleDef {
  return {
    ...d,
    nameKey: `modules.${d.id}.name` as TKey,
    descKey: `modules.${d.id}.desc` as TKey,
    tagKeys: [`modules.${d.id}.tag1` as TKey, `modules.${d.id}.tag2` as TKey],
    Page: lazy(d.load),
  }
}

export const modules: ModuleDef[] = [
  def({
    id: 'player',
    group: 'media',
    path: '/player',
    m1: '#5AA2FF',
    m2: '#2F6BEA',
    opens: ['video', 'audio'],
    load: () => import('@/features/player'),
  }),
  def({
    id: 'recorder',
    group: 'media',
    path: '/recorder',
    m1: '#FF7A7A',
    m2: '#E5484D',
    opens: [],
    load: () => import('@/features/recorder'),
  }),
  def({
    id: 'video',
    group: 'media',
    path: '/video',
    m1: '#8E9BFF',
    m2: '#4F46E5',
    opens: ['video'],
    load: () => import('@/features/video'),
  }),
  def({
    id: 'audio',
    group: 'media',
    path: '/audio',
    m1: '#4FE0CF',
    m2: '#0F8F83',
    opens: ['audio', 'video'],
    load: () => import('@/features/audio'),
  }),
  def({
    id: 'subtitle',
    group: 'media',
    path: '/subtitle',
    m1: '#6CC8FF',
    m2: '#0B72B5',
    opens: ['subtitle', 'video', 'audio'],
    load: () => import('@/features/subtitle'),
  }),
  def({
    id: 'gif',
    group: 'media',
    path: '/gif',
    m1: '#F07CF5',
    m2: '#C026D3',
    opens: ['video', 'image'],
    load: () => import('@/features/gif'),
  }),
  def({
    id: 'convert',
    group: 'image',
    path: '/convert',
    m1: '#5BE08A',
    m2: '#16A34A',
    opens: ['image'],
    load: () => import('@/features/convert'),
  }),
  def({
    id: 'tools',
    group: 'image',
    path: '/tools',
    m1: '#FF7C95',
    m2: '#E11D48',
    opens: ['image'],
    load: () => import('@/features/tools'),
  }),
  def({
    id: 'stitch',
    group: 'image',
    path: '/stitch',
    m1: '#38D4E8',
    m2: '#0891B2',
    opens: ['image'],
    load: () => import('@/features/stitch'),
  }),
  def({
    id: 'qr',
    group: 'image',
    path: '/qr',
    m1: '#5B6B83',
    m2: '#1E293B',
    opens: ['image'],
    load: () => import('@/features/qr'),
  }),
  def({
    id: 'pdf',
    group: 'pdf',
    path: '/pdf',
    m1: '#FF8A5B',
    m2: '#D9480F',
    opens: ['pdf'],
    load: () => import('@/features/pdf'),
  }),
  def({
    id: 'pdfconvert',
    group: 'docs',
    path: '/pdfconvert',
    m1: '#FFC14D',
    m2: '#D97706',
    opens: ['pdf', 'image'],
    load: () => import('@/features/pdf/convertPage'),
  }),
  def({
    id: 'doc2pdf',
    group: 'docs',
    path: '/doc2pdf',
    m1: '#A38BFF',
    m2: '#6D4AE8',
    opens: ['text'],
    load: () => import('@/features/doc2pdf/page'),
  }),
  def({
    id: 'text',
    group: 'docs',
    path: '/text',
    m1: '#A9DB4B',
    m2: '#5B8A12',
    opens: ['text', 'subtitle'],
    load: () => import('@/features/text'),
  }),
  def({
    id: 'archive',
    group: 'utility',
    path: '/archive',
    m1: '#DDAE7C',
    m2: '#9A5B22',
    opens: ['archive'],
    load: () => import('@/features/archive'),
  }),
  def({
    id: 'files',
    group: 'utility',
    path: '/files',
    m1: '#93ABD6',
    m2: '#46639C',
    opens: ['image', 'pdf', 'video', 'audio', 'text', 'subtitle', 'archive', 'other'],
    load: () => import('@/features/files'),
  }),
  def({
    id: 'days',
    group: 'utility',
    path: '/days',
    m1: '#E59AD0',
    m2: '#9C3D84',
    opens: [],
    load: () => import('@/features/days'),
  }),
]

export const moduleById = Object.fromEntries(modules.map((m) => [m.id, m])) as Record<
  ModuleId,
  ModuleDef
>

export const groups: Array<{ id: ModuleGroup; labelKey: TKey }> = [
  { id: 'media', labelKey: 'nav.groups.media' },
  { id: 'image', labelKey: 'nav.groups.image' },
  { id: 'pdf', labelKey: 'nav.groups.pdf' },
  { id: 'docs', labelKey: 'nav.groups.docs' },
  { id: 'utility', labelKey: 'nav.groups.utility' },
]

export function moduleFromPath(pathname: string): ModuleDef | undefined {
  return modules.find((m) => pathname === m.path || pathname.startsWith(`${m.path}/`))
}

const preloaded = new Set<ModuleId>()
/** hover 卡片或閒置時預取模組 chunk */
export function preloadModule(id: ModuleId) {
  if (preloaded.has(id)) return
  preloaded.add(id)
  moduleById[id].load().catch(() => preloaded.delete(id))
}
