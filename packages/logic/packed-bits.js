// Both HDL frontends order packed values from the declared MSB to the LSB.
// Callers must validate the two endpoints and bound the width first.
export function packedBits(id, left, right) {
  if (left === null) return [{ index: null, name: id }];
  const step = Math.sign(right - left);
  return Array.from({ length: Math.abs(left - right) + 1 }, (_, i) => {
    const index = left + i * step;
    return { index, name: id + '_' + index };
  });
}
