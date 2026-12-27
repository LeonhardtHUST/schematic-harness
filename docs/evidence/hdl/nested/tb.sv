module tb;
  parameter integer W = 2;
  logic clk, rst_n;
  logic [W-1:0] data;
  wire [W-1:0] out;
  integer a, b;
`ifdef FLAT
  tower dut (.*);
`else
  tower #(.W(W)) dut (.*);
`endif

  task observe;
    begin
`ifdef FLAT
      $display("%b %b %b %b %b", dut.lo__a__q, dut.lo__b__q, dut.hi__a__q, dut.hi__b__q, out);
`else
      $display("%b %b %b %b %b", dut.lo.a.q, dut.lo.b.q, dut.hi.a.q, dut.hi.b.q, out);
`endif
    end
  endtask

  task tick(input logic [W-1:0] value);
    begin
      data = value;
      #1 clk = 1;
      #1 observe();
      #1 clk = 0;
    end
  endtask

  initial begin
    clk = 0;
    rst_n = 1;
    data = '0;
    for (a = 0; a < (1 << W); a = a + 1)
      for (b = 0; b < (1 << W); b = b + 1) begin
        #1 rst_n = 0;
        #1 observe();
        tick('0);
        rst_n = 1;
        tick(a);
        tick(b);
        repeat (4) tick('0);
      end
  end
endmodule
