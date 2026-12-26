module half(
  input wire A,
  input wire B,
  output wire COUT,
  output wire SUM
);
  wire G1;
  wire G2;
  assign G1 = A ^ B;
  assign G2 = A & B;
  assign COUT = G2;
  assign SUM = G1;
endmodule
