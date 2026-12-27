module half(input wire A, B, output wire SUM, COUT);
  assign SUM = A ^ B;
  assign COUT = A & B;
endmodule
