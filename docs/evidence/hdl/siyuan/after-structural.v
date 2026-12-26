module mixed(
  input wire A,
  input wire B,
  input wire C,
  output wire Y,
  output wire Z
);
  wire G1;
  wire G2;
  wire G3;
  wire G4;
  wire G5;
  wire G6;
  nand (G1, A, B);
  nor (G2, B, C);
  xor (G3, G1, G2);
  not (G4, C);
  and (G5, G3, G4);
  or (G6, G3, A);
  assign Y = G5;
  assign Z = G6;
endmodule
