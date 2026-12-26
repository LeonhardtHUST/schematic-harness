module tb;
  parameter W = 3;
  reg [W:1] a;
  reg [0:W-1] b;
  wire [W:1] y;
  integer i, j;
`ifdef FLAT
  stripes dut (.A(a), .B(b), .Y(y));
`else
  stripes #(.W(W)) dut (.A(a), .B(b), .Y(y));
`endif
  initial begin
    for(i=0; i<(1<<W); i=i+1)
      for(j=0; j<(1<<W); j=j+1) begin
        a = i; b = j; #1;
        $display("%b %b %b", a, b, y);
      end
  end
endmodule
