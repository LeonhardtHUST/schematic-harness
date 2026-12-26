module tb;
  parameter W=2, MODE=0;
  reg [W:1] a;
  reg [0:W-1] b;
  wire [W:1] y;
  integer i;
`ifdef FLAT
  choose dut(a,b,y);
`else
  choose #(.W(W), .MODE(MODE)) dut(a,b,y);
`endif
  initial begin
    for (i=0; i<1<<(W*2); i=i+1) begin
      {a,b}=i;
      #1 $display("%b %b %b",a,b,y);
    end
  end
endmodule
