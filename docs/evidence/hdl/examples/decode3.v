module decode3(input A2,A1,A0, output Y0,Y1,Y2,Y3,Y4,Y5,Y6,Y7);
  wire lo0,lo1,lo2;
  assign lo0 = ~A0;
  assign lo1 = ~A1;
  assign lo2 = ~A2;
  assign Y0 = lo2 & lo1 & lo0;
  assign Y1 = lo2 & lo1 & A0;
  assign Y2 = lo2 & A1 & lo0;
  assign Y3 = lo2 & A1 & A0;
  assign Y4 = A2 & lo1 & lo0;
  assign Y5 = A2 & lo1 & A0;
  assign Y6 = A2 & A1 & lo0;
  assign Y7 = A2 & A1 & A0;
endmodule
