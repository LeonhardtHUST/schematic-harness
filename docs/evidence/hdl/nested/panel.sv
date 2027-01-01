
module panel #(parameter integer W = 3)
  (input logic clk, rst_n, input logic [0:0] flag, input logic [W-1:0] data, input logic [0:3] aux,
   output logic [0:0] parity, output logic [W-1:0] out, output logic [3:0] check);
  stage sticky (.clk(clk), .rst_n(rst_n), .d(flag), .q(parity));
  rack #(.W(W)) main (.clk(clk), .rst_n(rst_n), .data(data), .out(out));
  rack fixed (.clk(clk), .rst_n(rst_n), .data(aux), .out(check));
endmodule
