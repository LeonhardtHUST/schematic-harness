module half(input A,B, output SUM,COUT);
  wire t,left,right;
  nand (t, A, B);
  nand (left, A, t);
  nand (right, B, t);
  nand (SUM, left, right);
  nand (COUT, t, t);
endmodule
