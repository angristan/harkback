type Distribution = Map<number, bigint>

function add(dist: Distribution, value: number, count: bigint) {
  dist.set(value, (dist.get(value) ?? 0n) + count)
}

// Flip a whole group's sign at a time. Combine equal totals after each flip.
function signTest(deltas: number[], observed: number) {
  let sums = new Map([[0, 1]])
  for (const delta of deltas) {
    if (!delta) continue
    const next = new Map<number, number>()
    for (const [sum, mass] of sums) {
      for (const value of [sum - delta, sum + delta]) {
        next.set(value, (next.get(value) ?? 0) + mass / 2)
      }
    }
    sums = next
  }
  let tail = 0
  for (const [sum, mass] of sums) {
    if (Math.abs(sum) >= Math.abs(observed)) tail += mass
  }
  return Math.min(tail, 1)
}

// Draw as many groups as there are groups, with replacement. Group sizes
// differ, so track both the question count and net gain in each draw.
// Intended for small histories or a few distinct (size, net) pairs.
function interval(sizes: number[], deltas: number[]) {
  const options = new Map<number, Distribution>()
  for (const [i, size] of sizes.entries()) {
    const row = options.get(size) ?? new Map<number, bigint>()
    add(row, deltas[i], 1n)
    options.set(size, row)
  }
  let draws = new Map([[0, new Map([[0, 1n]])]])
  for (let i = 0; i < sizes.length; i++) {
    const next = new Map<number, Distribution>()
    for (const [n, totals] of draws) {
      for (const [size, votes] of options) {
        const row = next.get(n + size) ?? new Map<number, bigint>()
        for (const [delta, weight] of votes) {
          for (const [sum, count] of totals) add(row, sum + delta, weight * count)
        }
        next.set(n + size, row)
      }
    }
    draws = next
  }
  const scores = [...draws].flatMap(([n, totals]) =>
    [...totals].map(([sum, count]) => ({ score: 100 * sum / n, count })))
  scores.sort((a, b) => a.score - b.score)
  const total = BigInt(sizes.length) ** BigInt(sizes.length)
  function quantile(k: bigint) {
    let mass = 0n
    for (const { score, count } of scores) {
      mass += count
      if (40n * mass >= k * total) return score
    }
    throw Error("Incomplete distribution")
  }
  return [quantile(1n), quantile(39n)]
}

// Include every question in groups, even if neither method succeeded.
// Left and right may omit successes common to both methods.
export function paired(groups: number[][], left: number[], right: number[]) {
  const all = groups.flat(), ids = new Set(all)
  const a = new Set(left), b = new Set(right)
  if (!groups.length || groups.some(g => !g.length) || ids.size !== all.length ||
      all.some(i => !Number.isSafeInteger(i) || i < 0) ||
      a.size !== left.length || b.size !== right.length) throw Error("Invalid paired positions")
  if (left.some(i => !ids.has(i)) || right.some(i => !ids.has(i))) throw Error("Unknown question position")
  return pairedCounts(groups.map(group => {
    let gains = 0, losses = 0
    for (const id of group) {
      const d = Number(a.has(id)) - Number(b.has(id))
      if (d > 0) gains++
      if (d < 0) losses++
    }
    return { size: group.length, gains, losses }
  }))
}

// Per-history counts suffice when individual question positions are
// unavailable. Include ties in size, even in histories with no changes.
export function pairedCounts(groups: { size: number; gains: number; losses: number }[]) {
  let total = 0, gains = 0, losses = 0
  for (const group of groups) {
    const { size, gains: won, losses: lost } = group
    if (![size, won, lost].every(Number.isSafeInteger) || size <= 0 ||
        won < 0 || lost < 0 || won + lost > size) throw Error("Invalid paired counts")
    total += size
    gains += won
    losses += lost
  }
  if (!total || !Number.isSafeInteger(total)) throw Error("Invalid paired sample size")
  const deltas = groups.map(group => group.gains - group.losses)
  const net = gains - losses
  return {
    gains, losses, net, points: 100 * net / total, p: signTest(deltas, net),
    interval: interval(groups.map(group => group.size), deltas),
  }
}
