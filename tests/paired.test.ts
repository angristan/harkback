import { expect, test } from "bun:test"
import { paired, pairedCounts } from "../bench/paired"

test("group flips preserve simultaneous gains and losses and include ties in the tail probability", () => {
  const groups = [[0, 1, 2], [3, 4], [5], [6]]
  const left = [0, 1, 3, 5, 6], right = [2, 4, 6]
  // Net changes +1, 0, +1, 0 give four equally likely totals: -2, 0, 0, +2.
  expect(paired(groups, left, right)).toMatchObject({
    gains: 4, losses: 2, net: 2, points: 200 / 7, p: 0.5,
  })
  expect(paired(groups, left, left)).toEqual({
    gains: 0, losses: 0, net: 0, points: 0, p: 1, interval: [0, 0],
  })
})

test("the bootstrap divides by the number of questions in each draw", () => {
  const groups = [[0, 1, 2, 3], [4, 5], [6], [7, 8, 9]]
  const a = [0, 1, 2, 3, 6], b = [4, 5, 6, 8]
  // Directly enumerate all ordered samples of four groups with replacement.
  const draws = groups.reduce<number[][]>(rows =>
    rows.flatMap(row => groups.map(group => row.concat(group))), [[]])
  const scores = draws.map(row => {
    const net = row.filter(i => a.includes(i)).length - row.filter(i => b.includes(i)).length
    return 100 * net / row.length
  }).sort((a, b) => a - b)
  const bounds = [0.025, 0.975].map(p => scores[Math.ceil(scores.length * p) - 1])
  expect(paired(groups, a, b).interval).toEqual(bounds)
  expect(paired(groups, b, a).interval).toEqual([-bounds[1], -bounds[0]])
})

test("the two-sided sign test uses group magnitudes and accounts for neutral groups", () => {
  // The large change sets the sign, but half of the assignments reach magnitude 5.
  const groups = [[0, 1, 2, 3], [4], [5, 6]]
  expect(paired(groups, [0, 1, 2, 3, 4], []).p).toBe(0.5)
  expect(paired(groups, [0, 1, 2, 3], [4]).p).toBe(1)
  expect(paired([[0], [1]], [0], [1]).p).toBe(1)
})

test("unknown or repeated question positions cannot silently change the denominator", () => {
  for (const groups of [[], [[]], [[0], [0]], [[0, 0]], [[-1]], [[0.5]]]) {
    expect(() => paired(groups, [], [])).toThrow("Invalid")
  }
  expect(() => paired([[0]], [1], [])).toThrow("Unknown")
  expect(() => paired([[0]], [], [1])).toThrow("Unknown")
  expect(() => paired([[0]], [0, 0], [])).toThrow("Invalid")
  expect(() => paired([[0]], [], [0, 0])).toThrow("Invalid")
})

test("per-history counts preserve changes in both directions and ties", () => {
  const counts = [
    { size: 3, gains: 2, losses: 1 }, { size: 2, gains: 1, losses: 1 },
    { size: 1, gains: 1, losses: 0 }, { size: 1, gains: 0, losses: 0 },
  ]
  expect(pairedCounts(counts)).toEqual(paired([[0, 1, 2], [3, 4], [5], [6]], [0, 1, 3, 5, 6], [2, 4, 6]))
  expect(() => pairedCounts([])).toThrow("Invalid")
  for (const [size, gains, losses] of [[0, 0, 0], [1, 1, 1], [1, -1, 0], [1, 0, 0.5], [NaN, 0, 0]]) {
    expect(() => pairedCounts([{ size, gains, losses }])).toThrow("Invalid")
  }
})
