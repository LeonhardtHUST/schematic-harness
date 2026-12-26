module tb;
  parameter W = 2;
  reg [W:0] a;
  reg [0:W] b;
  wire [W:0] y;
  integer i;
`ifdef FLAT
  nested dut (.A(a), .B(b), .Y(y));
`else
  nested #(.W(W)) dut (.A(a), .B(b), .Y(y));
`endif
  initial begin
    for (i = 0; i < (1 << (2 * (W+1))); i = i + 1) begin
      {a,b} = i;
      #1;
      $display("%b %b %b", a, b, y);
    end
  end
endmodule
