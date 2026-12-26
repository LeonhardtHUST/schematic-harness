module mixed(input A,B,C, output Y,Z);
  wire p,q,r,s;
  nand (p,A,B);
  nor (q,B,C);
  xor (r,p,q);
  not (s,C);
  and (Y,r,s);
  or (Z,r,A);
endmodule
