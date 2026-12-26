module adder(
  input wire A,
  input wire B,
  input wire CIN,
  output wire COUT,
  output wire SUM
);
  wire U1_A;
  wire U1_B;
  wire U1_C;
  wire U1_D;
  wire U2_A;
  wire U2_B;
  wire U2_C;
  wire U2_D;
  wire U3_A;
  assign U1_A = ~(A & B);
  assign U1_B = ~(A & U1_A);
  assign U1_C = ~(U1_A & B);
  assign U1_D = ~(U1_B & U1_C);
  assign U2_A = ~(U1_D & CIN);
  assign U2_B = ~(U1_D & U2_A);
  assign U2_C = ~(U2_A & CIN);
  assign U2_D = ~(U2_B & U2_C);
  assign U3_A = ~(U1_A & U2_A);
  assign COUT = U3_A;
  assign SUM = U2_D;
endmodule
