module half(
  input wire A,
  input wire B,
  output wire COUT,
  output wire SUM
);
  wire G1;
  wire G2;
  and (G1, A, B);
  and (G2, A, B);
  assign COUT = G2;
  assign SUM = G1;
endmodule
