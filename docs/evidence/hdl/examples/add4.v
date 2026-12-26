module add4(input A0,A1,A2,A3,B0,B1,B2,B3,CIN,
            output S0,S1,S2,S3,COUT);
  wire p0,p1,p2,p3,c1,c2,c3;
  assign p0 = A0 ^ B0;
  assign S0 = p0 ^ CIN;
  assign c1 = (A0 & B0) | (p0 & CIN);
  assign p1 = A1 ^ B1;
  assign S1 = p1 ^ c1;
  assign c2 = (A1 & B1) | (p1 & c1);
  assign p2 = A2 ^ B2;
  assign S2 = p2 ^ c2;
  assign c3 = (A2 & B2) | (p2 & c2);
  assign p3 = A3 ^ B3;
  assign S3 = p3 ^ c3;
  assign COUT = (A3 & B3) | (p3 & c3);
endmodule
