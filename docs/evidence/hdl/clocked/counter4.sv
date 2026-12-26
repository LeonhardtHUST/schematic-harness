module counter4(input logic clk, rst, en, output logic [3:0] q);
  always_ff @(posedge clk)
    q <= rst ? 4'd0 : (en ? q + 4'd1 : q);
endmodule
