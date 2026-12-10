import { describe, expect, it } from 'vitest'
import { isLayoutId, layoutName, sortLayouts } from '../src/shared/layouts.js'

describe('layouts', () => {
  it.each([
    ['default', true],
    ['2e12d61c-5b29-452e-bd77-3b9e63059596', true],
    ['../apps', false],
    ['a b', false],
    ['', false],
    [undefined, false]
  ])('isLayoutId(%j) is %j', (id, ok) => expect(isLayoutId(id)).toBe(ok))

  it('names the default layout and unnamed ones', () => {
    expect(layoutName({}, 'default')).toBe('Default')
    expect(layoutName({}, 'x')).toBe('Unnamed layout')
    expect(layoutName({ name: 'Cockpit' }, 'x')).toBe('Cockpit')
  })

  it('sorts Default first, then by name', () => {
    const sorted = sortLayouts([
      { id: 'b', name: 'Salon' },
      { id: 'default', name: 'Default' },
      { id: 'a', name: 'Cockpit' }
    ])
    expect(sorted.map((l) => l.name)).toEqual(['Default', 'Cockpit', 'Salon'])
  })
})
