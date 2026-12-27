module exchange #(parameter W=2)
  (input logic c, reset, en, output logic [0:W-1] a, b);
  gated #(.N(W)) left_lane (.z(a), .d(b), .en(en), .clk(c), .rst(reset));
  register_step #(.SIZE(W)) right_lane (.clk(c), .rst(reset), .d(a), .q(b));
endmodule

module gated #(parameter N=1)
  (input logic clk, rst, en, input logic [N-1:0] d, output logic [0:N-1] z);
  logic [N-1:0] history;
  assign z = history;
  always_ff @(negedge clk)
    if (rst) history <= '0;
    else history <= en ? d : history;
endmodule

module register_step #(parameter SIZE=1)
  (input logic clk, rst, input logic [SIZE-1:0] d, output logic [SIZE-1:0] q);
  always_ff @(negedge clk)
    if (rst) q <= '1;
    else q <= d;
endmodule
