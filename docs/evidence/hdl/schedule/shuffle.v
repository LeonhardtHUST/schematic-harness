module shuffle(input B, A, C, output Z, Y, W);
  wire aa, b, x, z, spare;
  or (x, A, C);
  and (aa, x, B);
  xor (b, A, B);
  not (z, aa);
  nand (spare, A, B);
  assign Z = z;
  assign Y = b;
  assign W = A & C;
endmodule
