module neighbors(input X0, X1, X2, X3, X4, X5, X6, X7, X8, X9, X10, X11, X12, X13, X14, X15, X16, X17, X18, X19, X20, X21, X22, X23,
  output Y0, Y1, Y2, Y3, Y4, Y5, Y6, Y7, Y8, Y9, Y10, Y11, Y12, Y13, Y14, Y15, Y16, Y17, Y18, Y19, Y20, Y21, Y22, Y23, Z);
  assign Y0 = X0 ^ X1;
  assign Y1 = X1 ^ X2;
  assign Y2 = X2 ^ X3;
  assign Y3 = X3 ^ X4;
  assign Y4 = X4 ^ X5;
  assign Y5 = X5 ^ X6;
  assign Y6 = X6 ^ X7;
  assign Y7 = X7 ^ X8;
  assign Y8 = X8 ^ X9;
  assign Y9 = X9 ^ X10;
  assign Y10 = X10 ^ X11;
  assign Y11 = X11 ^ X12;
  assign Y12 = X12 ^ X13;
  assign Y13 = X13 ^ X14;
  assign Y14 = X14 ^ X15;
  assign Y15 = X15 ^ X16;
  assign Y16 = X16 ^ X17;
  assign Y17 = X17 ^ X18;
  assign Y18 = X18 ^ X19;
  assign Y19 = X19 ^ X20;
  assign Y20 = X20 ^ X21;
  assign Y21 = X21 ^ X22;
  assign Y22 = X22 ^ X23;
  assign Y23 = X23 ^ X0;
  assign Z = X0 ^ X1 ^ X2 ^ X3 ^ X4 ^ X5 ^ X6 ^ X7 ^ X8 ^ X9 ^ X10 ^ X11 ^ X12 ^ X13 ^ X14 ^ X15 ^ X16 ^ X17 ^ X18 ^ X19 ^ X20 ^ X21 ^ X22 ^ X23;
endmodule
