module adder(input wire A, B, CIN, output wire COUT, SUM);
  assign SUM = A ^ B ^ CIN;
  assign COUT = (A & B) | (A & CIN) | (B & CIN);
endmodule
