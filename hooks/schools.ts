import type { Rarity, School } from '../types'
import type { Rgb } from './canvas'

export const SCHOOL_NAMES: Readonly<Record<School, string>> = { ash: 'Tro', judge: 'Phán Quan', warden: 'Thống Lĩnh' }
export const RARITY_NAMES: Readonly<Record<Rarity, string>> = { common: 'Thường', rare: 'Hiếm', epic: 'Sử thi', legendary: 'Huyền thoại' }
/** The light each school's blade leaves; a knight without a contract has cold steel. */
export const SCHOOL_GLOW: Readonly<Record<School | 'none', Rgb>> = { none: [150, 190, 235], ash: [255, 112, 64], judge: [255, 226, 160], warden: [255, 186, 66] }
