// 非归档，顶层输出端口在输入之前
module top #(parameter W = 1)(
  output logic [W-1:0] result,
  input logic [0:W-1] value, input logic gate, clk, rst);
  logic [W-1:0] x, y;
  store #(.B(W)) c(.reset(rst), .clock(clk), .i(y), .e(gate), .o(result));
  store #(.B(W)) a(.reset(rst), .clock(clk), .i(value), .e(gate), .o(x));
  store #(.B(W)) b(.reset(rst), .clock(clk), .i(x), .e(gate), .o(y));
endmodule
module store #(parameter B = 3)(
  input logic reset, clock, e, output logic [B-1:0] o, input logic [B-1:0] i);
  always_ff @(negedge clock or posedge reset) begin
    if(reset) o <= '1;
    else o <= e ? i : o;
  end
endmodule
