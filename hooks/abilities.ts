import type { Item, School } from '../types'
import { STAGE_LEVELS } from './knight'

/** What a school can do from a level on: a prompt put in the prompt box, which the user reads and sends. */
export type Ability = { id: string; level: number; name: string; about: string; prompt: (items: readonly Item[]) => string }

/** The tasks named in a prompt. */
const NAMED = 8

const LABEL_MAX = 120
/** A label may hold somebody else's words, such as a ticket's title: in a prompt it stays one short line inside its quotes. */
const plain = (label: string): string => label.replace(/[\s\p{C}]+/gu, ' ').replaceAll('"', "'").trim().slice(0, LABEL_MAX)
const labels = (items: readonly Item[], isWanted: (i: Item) => boolean): string[] => items.filter(isWanted).map(i => plain(i.label))
const current = (items: readonly Item[]): string => labels(items, i => i.status === 'in_progress')[0] ?? labels(items, i => i.status === 'pending')[0] ?? ''
const next = (items: readonly Item[]): string => labels(items, i => i.status === 'pending')[0] ?? current(items)
const quoted = (label: string): string => (label === '' ? '' : `: "${label}"`)

function open(items: readonly Item[]): string {
  const names = labels(items, i => i.status !== 'completed')
  if (names.length === 0) return 'Phần việc còn lại của yêu cầu gần nhất.'

  return `Các việc còn lại:\n${names.slice(0, NAMED).map(n => `- ${n}`).join('\n')}${names.length > NAMED ? `\n- và ${names.length - NAMED} việc nữa trong danh sách` : ''}`
}

const [, SECOND, THIRD, FOURTH] = STAGE_LEVELS

export const ABILITIES: Readonly<Record<School, readonly Ability[]>> = {
  ash: [
    { id: 'forge', level: SECOND, name: 'Rèn', about: 'test, lint, rồi commit phần còn dở', prompt: () => 'Chạy test và lint cho phần vừa sửa ở mọi repo đã đụng tới. Có lỗi thì sửa. Khi sạch, commit phần còn dở trên nhánh feature theo quy ước của repo. Không push.' },
    { id: 'finish', level: THIRD, name: 'Dọn chiến trường', about: 'làm xong hẳn việc đang dở', prompt: items => `Làm xong hẳn việc đang dở${quoted(current(items))}. Kiểm chứng bằng test, cập nhật danh sách, rồi báo kết quả. Chưa sang việc khác.` },
    { id: 'triumph', level: FOURTH, name: 'Khải hoàn', about: 'soạn nội dung MR từ cả nhánh', prompt: () => 'Đọc toàn bộ diff của nhánh này so với nhánh gốc, rồi soạn nội dung MR: tóm tắt, thay đổi chính, cách kiểm tra, rủi ro. Chỉ soạn, chưa tạo MR.' },
  ],
  judge: [
    { id: 'weigh', level: SECOND, name: 'Soi lại', about: 'kiểm từng khẳng định của câu trả lời cuối', prompt: () => 'Liệt kê từng khẳng định trong câu trả lời gần nhất của bạn. Với mỗi cái, chạy lệnh hoặc đọc file để kiểm, rồi ghi đúng, sai hay chưa kiểm được, kèm bằng chứng.' },
    { id: 'break', level: THIRD, name: 'Phá thử', about: 'viết test cố làm hỏng thay đổi vừa rồi', prompt: () => 'Viết test cố làm hỏng thay đổi vừa rồi: giá trị biên, dữ liệu rỗng hoặc xấu, chạy song song, lỗi giữa chừng. Chạy chúng. Test nào lộ lỗi thì giữ lại và sửa lỗi đó.' },
    { id: 'verdict', level: FOURTH, name: 'Phán quyết', about: 'review độc lập cả diff', prompt: () => 'Giao một subagent review độc lập, chỉ đọc, toàn bộ diff của nhánh này. Xếp lỗi theo mức nghiêm trọng, mỗi lỗi kèm một tình huống hỏng cụ thể. Sửa lỗi CRITICAL và HIGH, rồi gửi lại cho chính reviewer đó xác nhận.' },
  ],
  warden: [
    { id: 'split', level: SECOND, name: 'Chia quân', about: 'giao việc độc lập cho subagent song song', prompt: items => `${open(items)}\n\nViệc nào độc lập thì giao mỗi việc cho một subagent chạy song song; agent nào sửa code thì có worktree riêng. Kiểm kết quả thật trước khi báo xong.` },
    { id: 'scout', level: THIRD, name: 'Trinh sát', about: 'thăm dò trước việc kế tiếp', prompt: items => `Trước khi làm việc kế tiếp${quoted(next(items))}, giao vài subagent chỉ đọc đi tìm song song: code liên quan, chỗ gọi tới, test đang có, bẫy đã biết. Tóm tắt kèm file:dòng, rồi đề xuất cách làm.` },
    { id: 'siege', level: FOURTH, name: 'Tổng công', about: 'chia phần còn lại thành nhiều đợt', prompt: items => `${open(items)}\n\nChia phần này thành các đợt không đụng file của nhau và nêu cách chia trước. Sau đó chạy từng đợt bằng subagent, mỗi agent một worktree, ghép lại và chạy toàn bộ test sau mỗi đợt.` },
  ],
}
