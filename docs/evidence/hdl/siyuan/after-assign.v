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
  assign G1 = ~(A & B);
  assign G2 = ~(B | C);
  assign G3 = G1 ^ G2;
  assign G4 = ~C;
  assign G5 = G3 & G4;
  assign G6 = G3 | A;
  assign Y = G5;
  assign Z = G6;
endmodule
