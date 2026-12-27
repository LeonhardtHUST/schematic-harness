module mixed(input A, B, output FIRST, MIDDLE, THIRD);
  assign FIRST = A & B;
  assign MIDDLE = A ^ B;
  assign THIRD = A | B;
endmodule
