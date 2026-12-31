import { addDays } from './date.utils';

describe('addDays', () => {
  it('suma días devolviendo una fecha nueva sin mutar la original', () => {
    const original = new Date(2026, 0, 10, 12, 30, 0);
    const originalTime = original.getTime();

    const result = addDays(original, 7);

    expect(result).not.toBe(original);
    expect(original.getTime()).toBe(originalTime);
    expect(result.getFullYear()).toBe(2026);
    expect(result.getMonth()).toBe(0);
    expect(result.getDate()).toBe(17);
    expect(result.getHours()).toBe(12);
    expect(result.getMinutes()).toBe(30);
  });

  it('cruza fin de mes y fin de año correctamente', () => {
    const januaryEnd = new Date(2026, 0, 30, 10, 0, 0);
    const afterThree = addDays(januaryEnd, 3);
    expect(afterThree.getMonth()).toBe(1);
    expect(afterThree.getDate()).toBe(2);

    const decemberEnd = new Date(2026, 11, 30, 10, 0, 0);
    const newYear = addDays(decemberEnd, 2);
    expect(newYear.getFullYear()).toBe(2027);
    expect(newYear.getMonth()).toBe(0);
    expect(newYear.getDate()).toBe(1);
  });

  it('acepta días negativos y cero', () => {
    const date = new Date(2026, 5, 15, 8, 0, 0);
    expect(addDays(date, 0).getTime()).toBe(date.getTime());
    expect(addDays(date, -15).getDate()).toBe(31);
    expect(addDays(date, -15).getMonth()).toBe(4);
  });
});
