module half(
  input wire A,
  input wire B,
  output wire COUT,
  output wire SUM
);
  wire U1_A;
  wire U1_B;
  wire U1_C;
  wire U1_D;
  wire U2_A;
  assign U1_A = ~(A & B);
  assign U1_B = ~(A & U1_A);
  assign U1_C = ~(B & U1_A);
  assign U1_D = ~(U1_B & U1_C);
  assign U2_A = ~(U1_A & U1_A);
  assign COUT = U2_A;
  assign SUM = U1_D;
endmodule
