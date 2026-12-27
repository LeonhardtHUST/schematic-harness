module tb #(parameter W=2);
  logic clk, rst_n;
  logic [W-1:0] data;
  wire [W-1:0] out;
  integer a, b;
`ifdef FLAT
  pipeline dut (.*);
  wire [W-1:0] mid = dut.first__q;
`else
  pipeline #(.W(W)) dut (.*);
  wire [W-1:0] mid = dut.first.q;
`endif

  task sample;
    #1;
    $display("%b %b", mid, out);
  endtask

  initial begin
    clk = 0;
    rst_n = 1;
    for (a = 0; a < (1 << W); a = a + 1)
      for (b = 0; b < (1 << W); b = b + 1) begin
        #1; data = a; rst_n = 0; sample();
        clk = 1; sample();
        clk = 0; rst_n = 1;
        #1; clk = 1; sample();
        clk = 0; data = b;
        #1; clk = 1; sample();
        clk = 0;
      end
  end
endmodule

module tb_exchange #(parameter W=2);
  logic c, reset, en;
  wire [0:W-1] a, b;
  integer mask, i;
`ifdef FLAT
  exchange dut (.*);
`else
  exchange #(.W(W)) dut (.*);
`endif
  initial begin
    c = 1;
    for (mask = 0; mask < 16; mask = mask + 1) begin
      reset = 1;
      en = 0;
      #1; c = 0;
      #1; $display("%b %b", a, b);
      reset = 0;
      for (i = 0; i < 4; i = i + 1) begin
        en = mask[i];
        c = 1;
        #1; $display("%b %b", a, b);
        c = 0;
        #1; $display("%b %b", a, b);
      end
      c = 1;
    end
  end
endmodule
