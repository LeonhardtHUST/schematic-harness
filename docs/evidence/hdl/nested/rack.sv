
module rack #(parameter integer W = 4)
  (input logic clk, rst_n, input logic [W-1:0] data, output logic [W-1:0] out);
  logic [0:W-1] link;
  tower #(.W(W)) first (.clk(clk), .rst_n(rst_n), .data(data), .out(link));
  tower #(.W(W)) last (.clk(clk), .rst_n(rst_n), .data(link), .out(out));
endmodule
