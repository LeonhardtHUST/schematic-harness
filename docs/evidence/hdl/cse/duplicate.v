module dup(input b,a,output z,y);
  assign z=a|b;
  assign y=b|a;
endmodule
