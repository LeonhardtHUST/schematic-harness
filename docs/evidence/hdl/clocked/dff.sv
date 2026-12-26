module dff(input logic clk, rst, d, output logic q);
  always_ff @(posedge clk)
    q <= rst ? 1'b0 : d;
endmodule
