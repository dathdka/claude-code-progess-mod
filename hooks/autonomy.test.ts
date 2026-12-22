import { expect, test } from 'claude-code/testing'

import { NO_AUTONOMY, isRaise, levelLabels, levelNote, raisePrompt, withLevel, withOrigin } from './autonomy'

test('a session starts at the asking level and tells Claude nothing', () => {
  expect(NO_AUTONOMY.level).toBe('ask')
  expect(levelNote(NO_AUTONOMY, ['test'])).toBeUndefined()
})

test('the push level covers commits and pushes, and names merge requests as not covered', () => {
  const note = levelNote(withLevel(NO_AUTONOMY, 'push'), ['test']) ?? ''
  expect(note).toContain('"Tới push"')
  expect(note).toContain('git push -u origin <branch>')
  expect(note).toMatch(/Not covered[^.]*opening a merge or pull request/)
})

test('the merge request level names the branches it may target', () => {
  const note = levelNote(withLevel(NO_AUTONOMY, 'mr'), ['test', 'qa']) ?? ''
  expect(note).toContain('"Tới MR"')
  expect(note).toContain('`test`, `qa`')
  expect(note).toMatch(/Not covered[^.]*into any other branch/)
})

test('a lowered session keeps telling Claude that the earlier level is void', () => {
  const lowered = withLevel(withLevel(NO_AUTONOMY, 'mr'), 'ask')
  expect(lowered.isLowered).toBe(true)
  expect(levelNote(lowered, ['test'])).toContain('void')
})

test('the next prompt of the user ends the lowered state, a prompt of a plugin does not', () => {
  const lowered = withLevel(withLevel(NO_AUTONOMY, 'push'), 'ask')
  expect(withOrigin(lowered, 'plugin').isLowered).toBe(true)
  expect(withOrigin(lowered, 'composer').isLowered).toBe(false)
  expect(withOrigin(lowered, 'composer').isPersonTurn).toBe(true)
  expect(withOrigin(lowered, 'task-notification').isPersonTurn).toBe(false)
  expect(withOrigin(lowered, 'bridge').isPersonTurn).toBe(true)
})

test('only a step up is a raise', () => {
  expect(isRaise('ask', 'push')).toBe(true)
  expect(isRaise('push', 'mr')).toBe(true)
  expect(isRaise('mr', 'push')).toBe(false)
  expect(isRaise('push', 'push')).toBe(false)
})

test('the raise prompt continues only what waited for this approval', () => {
  expect(raisePrompt(withLevel(NO_AUTONOMY, 'push'), ['test'])).toContain('stopped only for an approval')
})

test('the labels shrink with the pane and always fit', () => {
  expect(levelLabels(60)).toEqual({ title: 'Tự động', labels: ['Hỏi từng bước', 'Tới push', 'Tới MR'] })
  expect(levelLabels(35)).toEqual({ title: '', labels: ['Hỏi từng bước', 'Tới push', 'Tới MR'] })
  expect(levelLabels(20)).toEqual({ title: '', labels: ['Hỏi', 'Push', 'MR'] })
})
