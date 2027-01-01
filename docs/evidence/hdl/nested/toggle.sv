module toggle #(parameter integer W = 4)
  (input logic clk, rst_n, input logic [W-1:0] data, output logic [W-1:0] out);
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) out <= '0;
    else out <= data ^ out;
  end
endmodule
