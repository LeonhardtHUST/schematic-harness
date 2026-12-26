module mux(input D0,D1,S, output Y);
  assign Y = S ? D1 : D0;
endmodule
