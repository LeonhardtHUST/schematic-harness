module pair(input wire A, B, output wire Y, Z);
  nand (Y, A, B);
  assign Z = Y;
endmodule
