module fanout(input A,B,C,F, output X,Y,Z,T);
  wire p;
  xor (p,A,B);
  and (X,p,C);
  or (Y,p,A);
  nand (Z,p,B);
  nor (T,p,F);
endmodule
