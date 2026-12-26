// Hand-written M0 fixture. Only the nine gates driving SUM and COUT.
module adder(input A, B, CIN, output SUM, COUT);
  wire NAB, N1, N2, X, NXC, N3, N4;
  assign NAB = ~(A & B);
  assign N1 = ~(A & NAB);
  assign N2 = ~(NAB & B);
  assign X = ~(N1 & N2);
  assign NXC = ~(X & CIN);
  assign N3 = ~(X & NXC);
  assign N4 = ~(NXC & CIN);
  assign SUM = ~(N3 & N4);
  assign COUT = ~(NAB & NXC);
endmodule
