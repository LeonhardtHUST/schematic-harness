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
  nand (U1_A, A, B);
  nand (U1_B, A, U1_A);
  nand (U1_C, U1_A, B);
  nand (U1_D, U1_B, U1_C);
  nand (U2_A, U1_D, CIN);
  nand (U2_B, U1_D, U2_A);
  nand (U2_C, U2_A, CIN);
  nand (U2_D, U2_B, U2_C);
  nand (U3_A, U1_A, U2_A);
  assign COUT = U3_A;
  assign SUM = U2_D;
endmodule
